//! Linux-only integration fixes.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Variables the AppImage runtime injects so the bundled WebKit/GTK can load.
/// Leaking them into `xdg-open`, the browser, Steam or a relaunched copy makes
/// those programs load the AppImage's libraries and crash or open nothing.
const APPIMAGE_VARIABLES: &[&str] = &[
    "LD_LIBRARY_PATH",
    "LD_PRELOAD",
    "GDK_PIXBUF_MODULE_FILE",
    "GDK_PIXBUF_MODULEDIR",
    "GIO_MODULE_DIR",
    "GIO_EXTRA_MODULES",
    "GI_TYPELIB_PATH",
    "GTK_PATH",
    "GTK_EXE_PREFIX",
    "GTK_DATA_PREFIX",
    "GTK_IM_MODULE_FILE",
    "GST_PLUGIN_PATH",
    "GST_PLUGIN_SYSTEM_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0",
    "GST_PLUGIN_SCANNER",
    "GSETTINGS_SCHEMA_DIR",
    "PYTHONHOME",
    "PYTHONPATH",
    "PERLLIB",
    "QT_PLUGIN_PATH",
    "APPDIR",
    "APPIMAGE",
    "ARGV0",
    "OWD",
    WAYLAND_PRELOAD_MARKER,
];

const WAYLAND_PRELOAD_MARKER: &str = "UNCHARTABLE_WAYLAND_PRELOADED";
const SYSTEM_WAYLAND_CLIENT: &[&str] = &[
    "/usr/lib/x86_64-linux-gnu/libwayland-client.so.0",
    "/usr/lib64/libwayland-client.so.0",
    "/usr/lib/libwayland-client.so.0",
    "/lib/x86_64-linux-gnu/libwayland-client.so.0",
];

/// The AppImage ships the `libwayland-client` of the build machine. On newer
/// distributions it does not match the system Mesa, and WebKit aborts with
/// "Could not create default EGL display: EGL_BAD_PARAMETER" (blank window).
/// The dynamic loader only honours `LD_PRELOAD` at process start, so restart
/// once with the system library preloaded. Returns only if no restart happened.
/// Set `UNCHARTABLE_KEEP_BUNDLED_WAYLAND=1` to opt out.
pub fn prefer_system_wayland_client() {
    use std::os::unix::process::CommandExt;

    if !running_as_appimage()
        || std::env::var_os("WAYLAND_DISPLAY").is_none()
        || std::env::var_os(WAYLAND_PRELOAD_MARKER).is_some()
        || std::env::var_os("UNCHARTABLE_KEEP_BUNDLED_WAYLAND").is_some()
    {
        return;
    }
    let existing = std::env::var("LD_PRELOAD").unwrap_or_default();
    if existing.contains("libwayland-client") {
        return;
    }
    let Some(library) = SYSTEM_WAYLAND_CLIENT
        .iter()
        .find(|candidate| Path::new(candidate).is_file())
    else {
        return;
    };
    let preload = if existing.is_empty() {
        (*library).to_string()
    } else {
        format!("{library}:{existing}")
    };
    let error = Command::new("/proc/self/exe")
        .args(std::env::args_os().skip(1))
        .env("LD_PRELOAD", preload)
        .env(WAYLAND_PRELOAD_MARKER, "1")
        .exec();
    eprintln!("could not restart with the system Wayland client library: {error}");
}

pub fn running_as_appimage() -> bool {
    std::env::var_os("APPIMAGE").is_some()
}

pub fn clean_appimage_env(command: &mut Command) {
    if !running_as_appimage() {
        return;
    }
    for variable in APPIMAGE_VARIABLES {
        command.env_remove(variable);
    }
    let Some(appdir) = std::env::var_os("APPDIR").map(PathBuf::from) else {
        return;
    };
    // The runtime prepends its own folders to these lists; drop only those.
    for variable in ["PATH", "XDG_DATA_DIRS"] {
        let Some(value) = std::env::var_os(variable) else {
            continue;
        };
        match without_folder(&value, &appdir) {
            Some(cleaned) => command.env(variable, cleaned),
            None => command.env_remove(variable),
        };
    }
    // The AppImage's folder disappears when the app closes.
    if std::env::current_dir().is_ok_and(|folder| folder.starts_with(&appdir))
        && let Some(home) = std::env::var_os("HOME")
    {
        command.current_dir(home);
    }
}

/// Removes the entries inside `folder` from a colon-separated list of paths.
fn without_folder(list: &OsStr, folder: &Path) -> Option<OsString> {
    let kept: Vec<_> = std::env::split_paths(list)
        .filter(|entry| !entry.as_os_str().is_empty() && !entry.starts_with(folder))
        .collect();
    if kept.is_empty() {
        return None;
    }
    std::env::join_paths(kept).ok()
}

/// Opens a URL or folder with the desktop's handler and a clean environment.
pub fn xdg_open(target: &str) -> Result<(), String> {
    let mut command = Command::new("xdg-open");
    command.arg(target);
    clean_appimage_env(&mut command);
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("xdg-open is unavailable: {error}"))
}

/// WebKitGTK renders a blank or flickering window with the proprietary NVIDIA
/// driver (both X11 and Wayland), and fails to create GBM buffers on
/// NVIDIA+Wayland. Must run before Tauri/WebKit start any threads.
pub fn configure_webview() {
    let uses_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
    let uses_nvidia = Path::new("/proc/driver/nvidia/version").exists()
        || std::env::var("__GLX_VENDOR_LIBRARY_NAME")
            .is_ok_and(|value| value.eq_ignore_ascii_case("nvidia"));
    for (name, value) in webview_overrides(uses_wayland, uses_nvidia, |name| {
        std::env::var_os(name).is_some()
    }) {
        // SAFETY: called first thing in `run`, before any other thread exists.
        unsafe { std::env::set_var(name, value) };
    }
}

pub fn webview_overrides(
    uses_wayland: bool,
    uses_nvidia: bool,
    is_set: impl Fn(&str) -> bool,
) -> Vec<(&'static str, &'static str)> {
    let mut overrides = Vec::new();
    if uses_nvidia && !is_set("WEBKIT_DISABLE_DMABUF_RENDERER") {
        overrides.push(("WEBKIT_DISABLE_DMABUF_RENDERER", "1"));
    }
    if uses_nvidia && uses_wayland && !is_set("WEBKIT_DMABUF_RENDERER_DISABLE_GBM") {
        overrides.push(("WEBKIT_DMABUF_RENDERER_DISABLE_GBM", "1"));
    }
    overrides
}

#[cfg(test)]
mod tests {
    use super::{webview_overrides, without_folder};

    #[test]
    fn drops_only_the_appimage_folders_from_path_lists() {
        let clean = |list: &str| {
            without_folder(list.as_ref(), "/tmp/.mount_app".as_ref())
                .map(|value| value.into_string().expect("utf-8"))
        };
        assert_eq!(
            clean("/tmp/.mount_app/usr/share/:/usr/share:/var/lib/flatpak/exports/share:"),
            Some("/usr/share:/var/lib/flatpak/exports/share".to_string())
        );
        assert_eq!(clean("/tmp/.mount_app/usr/share"), None);
    }

    #[test]
    fn applies_webkit_workarounds_only_for_nvidia() {
        assert!(webview_overrides(true, false, |_| false).is_empty());
        assert_eq!(
            webview_overrides(false, true, |_| false),
            vec![("WEBKIT_DISABLE_DMABUF_RENDERER", "1")]
        );
        assert_eq!(webview_overrides(true, true, |_| false).len(), 2);
        assert!(webview_overrides(true, true, |_| true).is_empty());
    }
}
