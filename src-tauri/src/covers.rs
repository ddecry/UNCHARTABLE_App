//! Local cover cache.
//!
//! Chart covers are served through short-lived signed storage URLs with no
//! cache headers, often at full resolution. Every launch would download every
//! original again. Instead each cover is fetched once, scaled down to a
//! thumbnail, stored as JPEG under the app cache directory and served from disk.

use image::{ImageReader, codecs::jpeg::JpegEncoder, imageops::FilterType};
use std::{
    collections::HashMap,
    io::Cursor,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State};
use tokio::sync::{Semaphore, watch};

const THUMBNAIL_EDGE: u32 = 480;
const JPEG_QUALITY: u8 = 82;
const MAX_COVER_BYTES: usize = 25 * 1024 * 1024;
const PARALLEL_DOWNLOADS: usize = 4;

type Pending = watch::Receiver<Option<Result<PathBuf, String>>>;

pub struct CoverCache {
    permits: Semaphore,
    in_flight: Mutex<HashMap<PathBuf, Pending>>,
}

impl Default for CoverCache {
    fn default() -> Self {
        Self {
            permits: Semaphore::new(PARALLEL_DOWNLOADS),
            in_flight: Mutex::new(HashMap::new()),
        }
    }
}

fn cache_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map(|directory| directory.join("covers"))
        .map_err(|error| format!("could not locate the cover cache: {error}"))
}

/// The file name encodes the chart and its content version, so a new cover
/// gets a new file and an outdated one is never shown.
fn cover_file_name(chart_id: &str, version: &str) -> String {
    let version: String = version
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(32)
        .collect();
    format!("{chart_id}-{version}.jpg")
}

fn make_thumbnail(bytes: &[u8], destination: &Path) -> Result<(), String> {
    let image = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| format!("unreadable cover: {error}"))?
        .decode()
        .map_err(|error| format!("unreadable cover: {error}"))?;
    let thumbnail = if image.width().max(image.height()) > THUMBNAIL_EDGE {
        image.resize(THUMBNAIL_EDGE, THUMBNAIL_EDGE, FilterType::Triangle)
    } else {
        image
    };
    let mut encoded = Vec::new();
    JpegEncoder::new_with_quality(&mut encoded, JPEG_QUALITY)
        .encode_image(&thumbnail.to_rgb8())
        .map_err(|error| format!("could not encode the cover: {error}"))?;
    // Write to a temporary name first so a crash never leaves half a file.
    let partial = destination.with_extension("part");
    std::fs::write(&partial, encoded)
        .and_then(|()| std::fs::rename(&partial, destination))
        .map_err(|error| format!("could not store the cover: {error}"))
}

async fn download_cover(chart_id: &str, destination: &Path) -> Result<(), String> {
    let response = crate::http_client()?
        .get(format!(
            "{}/api/charts/{chart_id}/cover?size=thumb",
            crate::API_ORIGIN
        ))
        .timeout(std::time::Duration::from_secs(45))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("could not download the cover: {error}"))?;
    if response
        .content_length()
        .is_some_and(|length| length as usize > MAX_COVER_BYTES)
    {
        return Err("the cover image is too large.".to_string());
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("could not download the cover: {error}"))?;
    if bytes.len() > MAX_COVER_BYTES {
        return Err("the cover image is too large.".to_string());
    }
    let destination = destination.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || make_thumbnail(&bytes, &destination))
        .await
        .map_err(|error| format!("could not process the cover: {error}"))?
}

/// Returns the local path of a chart's cover thumbnail, downloading it once.
/// Concurrent requests for the same cover share a single download.
#[tauri::command]
pub async fn chart_cover(
    app: AppHandle,
    cache: State<'_, Arc<CoverCache>>,
    chart_id: String,
    version: String,
) -> Result<String, String> {
    uuid::Uuid::parse_str(&chart_id).map_err(|_| "invalid chart id".to_string())?;
    let directory = cache_directory(&app)?;
    let destination = directory.join(cover_file_name(&chart_id, &version));
    if destination.is_file() {
        return Ok(destination.to_string_lossy().into_owned());
    }

    let (waiter, sender) = {
        let mut in_flight = cache
            .in_flight
            .lock()
            .map_err(|_| "the cover cache is unavailable.".to_string())?;
        match in_flight.get(&destination) {
            Some(receiver) => (Some(receiver.clone()), None),
            None => {
                let (sender, receiver) = watch::channel(None);
                in_flight.insert(destination.clone(), receiver);
                (None, Some(sender))
            }
        }
    };

    if let Some(mut receiver) = waiter {
        let result = receiver
            .wait_for(Option::is_some)
            .await
            .map_err(|_| "the cover download stopped.".to_string())?
            .clone()
            .expect("waited for a result");
        return result.map(|path| path.to_string_lossy().into_owned());
    }

    let result = async {
        let _permit = cache
            .permits
            .acquire()
            .await
            .map_err(|_| "the cover cache is unavailable.".to_string())?;
        std::fs::create_dir_all(&directory)
            .map_err(|error| format!("could not create the cover cache: {error}"))?;
        download_cover(&chart_id, &destination).await?;
        Ok(destination.clone())
    }
    .await;

    if let Ok(mut in_flight) = cache.in_flight.lock() {
        in_flight.remove(&destination);
    }
    if let Some(sender) = sender {
        let _ = sender.send(Some(result.clone()));
    }
    result.map(|path| path.to_string_lossy().into_owned())
}

/// Removes thumbnails not opened for 30 days so the cache cannot grow forever.
pub fn prune_old_covers(app: &AppHandle) {
    let Ok(directory) = cache_directory(app) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    let cutoff = std::time::SystemTime::now() - std::time::Duration::from_secs(30 * 24 * 60 * 60);
    for entry in entries.flatten() {
        let stale = entry
            .metadata()
            .and_then(|metadata| metadata.accessed().or_else(|_| metadata.modified()))
            .is_ok_and(|time| time < cutoff);
        if stale {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{cover_file_name, make_thumbnail};

    #[test]
    fn names_covers_by_chart_and_version() {
        assert_eq!(
            cover_file_name("abc", "2026-12-20T20:42:09.29+00:00"),
            "abc-20261220T204209290000.jpg"
        );
        assert_eq!(cover_file_name("abc", "../../etc"), "abc-etc.jpg");
    }

    #[test]
    fn scales_large_covers_down_to_a_thumbnail() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let mut png = Vec::new();
        image::RgbImage::new(1600, 900)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .expect("png fixture");
        let destination = directory.path().join("cover.jpg");
        make_thumbnail(&png, &destination).expect("thumbnail");
        let thumbnail = image::open(&destination).expect("readable thumbnail");
        assert_eq!((thumbnail.width(), thumbnail.height()), (480, 270));
    }
}
