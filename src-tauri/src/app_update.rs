//! In-app updater for the portable Windows executable and the Linux AppImage.
//!
//! Releases come from GitHub (`ddecry/UNCHARTABLE_App`). The asset for this
//! platform is downloaded to the app's data folder, checked against the SHA-256
//! file published in the same release, swapped in place and relaunched. The
//! replaced version never stays next to the app: it is kept with the backups or
//! removed.
//! `.deb`/`.rpm` installs are owned by the package manager, so they only get a
//! notification that opens the release page.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

const RELEASES_API: &str = "https://api.github.com/repos/ddecry/UNCHARTABLE_App/releases/latest";
const RELEASES_PAGE_PREFIX: &str = "https://github.com/ddecry/UNCHARTABLE_App/releases/";
const MAX_UPDATE_BYTES: u64 = 200 * 1024 * 1024;

static CANCELLED: AtomicBool = AtomicBool::new(false);

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    size: u64,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    assets: Vec<GithubAsset>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    current_version: String,
    latest_version: String,
    available: bool,
    title: String,
    notes: String,
    published_at: Option<String>,
    release_url: String,
    /// "portable", "appimage" or "manual" (deb/rpm/other: open the page)
    install_kind: String,
    asset_name: Option<String>,
    asset_size: Option<u64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AppUpdateProgress {
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    stage: String,
}

pub fn parse_version(value: &str) -> Option<(u64, u64, u64)> {
    let trimmed = value.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.').map(|part| part.parse::<u64>().ok());
    let major = parts.next()??;
    let minor = parts.next().unwrap_or(Some(0))?;
    let patch = parts.next().unwrap_or(Some(0))?;
    Some((major, minor, patch))
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    match (parse_version(latest), parse_version(current)) {
        (Some(latest), Some(current)) => latest > current,
        _ => false,
    }
}

fn install_kind() -> &'static str {
    if cfg!(target_os = "windows") {
        "portable"
    } else if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some() {
        "appimage"
    } else {
        "manual"
    }
}

fn select_asset<'a>(assets: &'a [GithubAsset], kind: &str) -> Option<&'a GithubAsset> {
    assets.iter().find(|asset| {
        let name = asset.name.to_ascii_lowercase();
        match kind {
            "portable" => name.ends_with(".exe"),
            "appimage" => {
                name.ends_with(".appimage")
                    && name.contains("amd64") == cfg!(target_arch = "x86_64")
            }
            _ => false,
        }
    })
}

/// Finds the expected hash for `asset_name` in a `sha256sum`-style file
/// (`<hash>  <name>` per line) or a file holding only the hash.
pub fn expected_hash(checksums: &str, asset_name: &str) -> Option<String> {
    let mut lone_hash = None;
    for line in checksums.lines() {
        let mut fields = line.split_whitespace();
        let Some(hash) = fields.next() else { continue };
        if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        match fields.next() {
            Some(name) if name.trim_start_matches('*') == asset_name => {
                return Some(hash.to_ascii_lowercase());
            }
            None => lone_hash = Some(hash.to_ascii_lowercase()),
            _ => {}
        }
    }
    lone_hash
}

fn is_trusted_download(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|parsed| {
        parsed.scheme() == "https"
            && parsed.host_str() == Some("github.com")
            && parsed
                .path()
                .starts_with("/ddecry/UNCHARTABLE_App/releases/download/")
    })
}

async fn latest_release() -> Result<GithubRelease, String> {
    let release: GithubRelease = crate::http_client()?
        .get(RELEASES_API)
        .header("accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|error| format!("could not reach GitHub to check for updates: {error}"))?
        .error_for_status()
        .map_err(|error| format!("GitHub did not return the latest release: {error}"))?
        .json()
        .await
        .map_err(|error| format!("could not read the latest release: {error}"))?;
    if release.draft || release.prerelease {
        return Err("the latest GitHub release is not a stable release.".to_string());
    }
    Ok(release)
}

fn describe(release: &GithubRelease) -> AppUpdateInfo {
    let current = env!("CARGO_PKG_VERSION");
    let kind = install_kind();
    let asset = select_asset(&release.assets, kind);
    AppUpdateInfo {
        current_version: current.to_string(),
        latest_version: release.tag_name.trim_start_matches('v').to_string(),
        available: is_newer(&release.tag_name, current),
        title: release
            .name
            .clone()
            .unwrap_or_else(|| release.tag_name.clone()),
        notes: release.body.clone().unwrap_or_default(),
        published_at: release.published_at.clone(),
        release_url: release.html_url.clone(),
        install_kind: if asset.is_some() { kind } else { "manual" }.to_string(),
        asset_name: asset.map(|value| value.name.clone()),
        asset_size: asset.map(|value| value.size),
    }
}

#[tauri::command]
pub async fn check_app_update() -> Result<AppUpdateInfo, String> {
    Ok(describe(&latest_release().await?))
}

/// The binary that gets replaced: the AppImage file itself on Linux (not the
/// extracted runtime), the running executable elsewhere.
fn replaceable_binary() -> Result<PathBuf, String> {
    if cfg!(target_os = "linux")
        && let Some(path) = std::env::var_os("APPIMAGE")
    {
        return Ok(PathBuf::from(path));
    }
    std::env::current_exe().map_err(|error| format!("could not locate the running app: {error}"))
}

fn previous_binary_path(binary: &Path) -> PathBuf {
    let mut name = binary.file_name().unwrap_or_default().to_os_string();
    name.push(".old");
    binary.with_file_name(name)
}

/// Downloads and replaced binaries wait here, out of sight.
fn work_directory() -> PathBuf {
    crate::local_data_dir().join("Updates")
}

/// Removes what the previous update left behind. The old process may still be
/// closing (Windows cannot delete a running exe), so this retries for a while.
pub fn cleanup_previous_update() {
    let Ok(binary) = replaceable_binary() else {
        return;
    };
    let previous = previous_binary_path(&binary);
    let work = work_directory();
    for _ in 0..20 {
        let _ = std::fs::remove_file(&previous);
        let _ = std::fs::remove_dir_all(&work);
        if !previous.exists() && !work.exists() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
}

/// Renames when possible, copies across drives otherwise.
fn move_file(source: &Path, destination: &Path) -> std::io::Result<()> {
    if std::fs::rename(source, destination).is_ok() {
        return Ok(());
    }
    if let Err(error) = std::fs::copy(source, destination) {
        let _ = std::fs::remove_file(destination);
        return Err(error);
    }
    let _ = std::fs::remove_file(source);
    Ok(())
}

/// Puts `staged` where `binary` is and returns where the old version went.
fn swap_binary(staged: &Path, binary: &Path) -> Result<PathBuf, String> {
    let previous = previous_binary_path(binary);
    let _ = std::fs::remove_file(&previous);
    // Windows allows renaming (not deleting) a running executable.
    std::fs::rename(binary, &previous).map_err(|error| {
        format!(
            "could not replace the app. Move UNCHARTABLE to a folder you can write to, or update from the release page: {error}"
        )
    })?;
    if let Err(error) = move_file(staged, binary) {
        let _ = std::fs::rename(&previous, binary);
        return Err(format!("could not install the update: {error}"));
    }
    Ok(previous)
}

/// Keeps only the version that was just replaced, for example
/// `Backups/App/UNCHARTABLE-1.0.0.exe`.
fn keep_previous_version(previous: &Path, binary: &Path, folder: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(folder)?;
    for entry in std::fs::read_dir(folder)?.flatten() {
        if entry
            .file_name()
            .to_string_lossy()
            .starts_with("UNCHARTABLE-")
        {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    let extension = binary
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy()))
        .unwrap_or_default();
    let name = format!("UNCHARTABLE-{}{extension}", env!("CARGO_PKG_VERSION"));
    move_file(previous, &folder.join(name))
}

fn emit(app: &AppHandle, downloaded_bytes: u64, total_bytes: Option<u64>, stage: &str) {
    let _ = app.emit(
        "app-update-progress",
        AppUpdateProgress {
            downloaded_bytes,
            total_bytes,
            stage: stage.to_string(),
        },
    );
}

/// Stops a download in progress; the installed version is left untouched.
#[tauri::command]
pub fn cancel_app_update() {
    CANCELLED.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn install_app_update(app: AppHandle, keep_backup: bool) -> Result<(), String> {
    CANCELLED.store(false, Ordering::Relaxed);
    let release = latest_release().await?;
    let info = describe(&release);
    if !info.available {
        return Err("UNCHARTABLE is already up to date.".to_string());
    }
    let asset = select_asset(&release.assets, &info.install_kind).ok_or_else(|| {
        "this installation updates through its package manager or the release page.".to_string()
    })?;
    if !is_trusted_download(&asset.browser_download_url) || asset.size > MAX_UPDATE_BYTES {
        return Err("the release asset failed the safety checks.".to_string());
    }
    let checksum_asset = release
        .assets
        .iter()
        .find(|candidate| candidate.name == format!("{}.sha256", asset.name))
        .or_else(|| {
            release.assets.iter().find(|candidate| {
                candidate.name.ends_with(".sha256")
                    && candidate
                        .name
                        .to_ascii_lowercase()
                        .contains(if cfg!(target_os = "linux") {
                            "linux"
                        } else {
                            "windows"
                        })
            })
        })
        .ok_or_else(|| "the release has no checksum for this platform.".to_string())?;
    if !is_trusted_download(&checksum_asset.browser_download_url) {
        return Err("the release checksum failed the safety checks.".to_string());
    }

    let client = crate::http_client()?;
    let checksums = client
        .get(&checksum_asset.browser_download_url)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("could not download the update checksum: {error}"))?
        .text()
        .await
        .map_err(|error| format!("could not read the update checksum: {error}"))?;
    let expected = expected_hash(&checksums, &asset.name)
        .ok_or_else(|| "the checksum file does not list this update.".to_string())?;

    let binary = replaceable_binary()?;
    let work = work_directory();
    std::fs::create_dir_all(&work)
        .map_err(|error| format!("could not prepare the update folder: {error}"))?;
    let staged = work.join(uuid::Uuid::new_v4().simple().to_string());

    emit(&app, 0, Some(asset.size), "downloading");
    let response = client
        .get(&asset.browser_download_url)
        .timeout(std::time::Duration::from_secs(900))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("could not download the update: {error}"))?;
    let total = response.content_length().or(Some(asset.size));
    let mut file = tokio::fs::File::create(&staged)
        .await
        .map_err(|error| format!("could not save the update: {error}"))?;
    let mut stream = response.bytes_stream();
    let mut hash = Sha256::new();
    let mut downloaded = 0u64;
    let mut last_emit = 0u64;
    let result: Result<(), String> = async {
        while let Some(chunk) = stream.next().await {
            if CANCELLED.load(Ordering::Relaxed) {
                return Err("the update was cancelled.".to_string());
            }
            let chunk =
                chunk.map_err(|error| format!("the update download was interrupted: {error}"))?;
            downloaded += chunk.len() as u64;
            if downloaded > MAX_UPDATE_BYTES {
                return Err("the update is larger than expected.".to_string());
            }
            hash.update(&chunk);
            file.write_all(&chunk)
                .await
                .map_err(|error| format!("could not save the update: {error}"))?;
            if downloaded - last_emit >= 256 * 1024 {
                last_emit = downloaded;
                emit(&app, downloaded, total, "downloading");
            }
        }
        file.flush()
            .await
            .map_err(|error| format!("could not save the update: {error}"))?;
        Ok(())
    }
    .await;
    drop(file);
    if let Err(error) = result {
        let _ = std::fs::remove_file(&staged);
        return Err(error);
    }
    if format!("{:x}", hash.finalize()) != expected {
        let _ = std::fs::remove_file(&staged);
        return Err("the downloaded update did not match its published checksum.".to_string());
    }

    emit(&app, downloaded, total, "installing");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o755))
            .map_err(|error| format!("could not mark the update as executable: {error}"))?;
    }
    let previous = swap_binary(&staged, &binary)?;
    let kept = keep_backup
        && keep_previous_version(&previous, &binary, &crate::backup_root().join("App")).is_ok();
    if !kept {
        let _ = std::fs::rename(&previous, work.join("previous"));
    }

    emit(&app, downloaded, total, "restarting");
    let mut command = std::process::Command::new(&binary);
    // An unchartable:// link that opened the app must survive the restart.
    command.args(std::env::args_os().skip(1));
    #[cfg(target_os = "linux")]
    crate::linux::clean_appimage_env(&mut command);
    // Otherwise the new version would see this one running and close itself.
    tauri_plugin_single_instance::destroy(&app);
    command.spawn().map_err(|error| {
        format!("the update is installed; reopen UNCHARTABLE to finish: {error}")
    })?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn open_release_page(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with(RELEASES_PAGE_PREFIX) {
        return Err("this release link is not allowed.".to_string());
    }
    crate::open_url(&app, &url)
}

#[cfg(test)]
mod tests {
    use super::{
        GithubAsset, expected_hash, is_newer, is_trusted_download, keep_previous_version,
        parse_version, select_asset, swap_binary,
    };

    #[test]
    fn swaps_the_app_and_keeps_only_the_last_version() {
        let temporary = tempfile::tempdir().expect("temporary directory");
        let desktop = temporary.path().join("Desktop");
        let backups = temporary.path().join("Backups");
        std::fs::create_dir_all(&desktop).expect("desktop");
        std::fs::create_dir_all(&backups).expect("backups");
        let binary = desktop.join("UNCHARTABLE.exe");
        let staged = temporary.path().join("staged");
        std::fs::write(&binary, b"old").expect("old app");
        std::fs::write(&staged, b"new").expect("new app");
        std::fs::write(backups.join("UNCHARTABLE-0.1.0.exe"), b"older").expect("older app");

        let previous = swap_binary(&staged, &binary).expect("swap");
        keep_previous_version(&previous, &binary, &backups).expect("keep");

        assert_eq!(std::fs::read(&binary).expect("app"), b"new");
        let names = |folder| -> Vec<_> {
            std::fs::read_dir(folder)
                .expect("list")
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().to_string())
                .collect()
        };
        assert_eq!(names(&desktop), ["UNCHARTABLE.exe"]);
        assert_eq!(
            names(&backups),
            [format!("UNCHARTABLE-{}.exe", env!("CARGO_PKG_VERSION"))]
        );
    }

    #[test]
    fn keeps_the_app_when_the_new_version_is_missing() {
        let temporary = tempfile::tempdir().expect("temporary directory");
        let binary = temporary.path().join("UNCHARTABLE.exe");
        std::fs::write(&binary, b"old").expect("old app");
        assert!(swap_binary(&temporary.path().join("missing"), &binary).is_err());
        assert_eq!(std::fs::read(&binary).expect("app"), b"old");
    }

    #[test]
    fn compares_release_versions() {
        assert_eq!(parse_version("v0.3.0"), Some((0, 3, 0)));
        assert_eq!(parse_version("1.2"), Some((1, 2, 0)));
        assert!(is_newer("v0.3.0", "0.2.0"));
        assert!(is_newer("v0.10.0", "0.9.9"));
        assert!(!is_newer("v0.2.0", "0.2.0"));
        assert!(!is_newer("garbage", "0.2.0"));
    }

    #[test]
    fn finds_the_windows_executable_with_or_without_a_version() {
        for name in ["UNCHARTABLE.exe", "UNCHARTABLE-v1.0.0.exe"] {
            let assets = [format!("{name}.sha256"), name.to_string()].map(|name| GithubAsset {
                name,
                size: 1,
                browser_download_url: String::new(),
            });
            let found = select_asset(&assets, "portable").expect("windows asset");
            assert_eq!(found.name, name);
        }
    }

    #[test]
    fn reads_sha256sum_files() {
        let hash = "a".repeat(64);
        let file = format!(
            "{hash}  UNCHARTABLE_0.3.0_amd64.AppImage\n{}  other.deb\n",
            "b".repeat(64)
        );
        assert_eq!(
            expected_hash(&file, "UNCHARTABLE_0.3.0_amd64.AppImage"),
            Some(hash.clone())
        );
        assert_eq!(
            expected_hash(&format!("{hash}\n"), "anything.exe"),
            Some(hash)
        );
        assert_eq!(expected_hash("nothing", "x"), None);
    }

    #[test]
    fn only_trusts_this_repository_release_assets() {
        assert!(is_trusted_download(
            "https://github.com/ddecry/UNCHARTABLE_App/releases/download/v0.3.0/UNCHARTABLE-v0.3.0.exe"
        ));
        assert!(!is_trusted_download(
            "https://github.com/someone/else/releases/download/v1/x.exe"
        ));
        assert!(!is_trusted_download(
            "http://github.com/ddecry/UNCHARTABLE_App/releases/download/v1/x.exe"
        ));
    }
}
