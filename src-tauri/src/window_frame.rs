//! Window frame tweaks for the custom title bar.

/// Windows 11 draws a 1 px border in the accent colour around undecorated
/// windows, which shows as a stray coloured line. Replace it with a quiet grey
/// so the window still stands out against other dark windows, keeping the
/// system shadow and rounded corners.
#[cfg(windows)]
pub fn style_system_border(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_BORDER_COLOR, DwmSetWindowAttribute};

    // COLORREF is 0x00BBGGRR: a neutral #333333.
    const BORDER_GREY: u32 = 0x0033_3333;
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let color = BORDER_GREY;
    // Older Windows versions ignore this attribute, which is fine.
    unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as _,
            DWMWA_BORDER_COLOR as u32,
            (&raw const color).cast(),
            size_of::<u32>() as u32,
        );
    }
}

#[cfg(not(windows))]
pub fn style_system_border(_window: &tauri::WebviewWindow) {}
