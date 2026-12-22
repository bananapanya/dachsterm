//! The mark on the app's icon while a new version waits: the Dock badge on macOS, an overlay on
//! the taskbar button on Windows. The title bar notice names the version. This one is seen while
//! the window is minimized or behind others.
use tauri::{AppHandle, Manager, WebviewWindow};

/// The main window carries the mark: the Dock badge belongs to the whole app, and on Windows the
/// main window's taskbar button is the app's.
const WINDOW: &str = "main";

/// Puts the mark on or takes it off. A failure only loses the mark; the title bar notice stays.
pub fn show(app: &AppHandle, pending: bool) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = apply(&window, pending);
    }
}

#[cfg(target_os = "macos")]
fn apply(window: &WebviewWindow, pending: bool) -> tauri::Result<()> {
    window.set_badge_label(pending.then(|| "↑".to_string()))
}

#[cfg(windows)]
fn apply(window: &WebviewWindow, pending: bool) -> tauri::Result<()> {
    let icon = pending.then(|| tauri::image::Image::new_owned(overlay(), OVERLAY, OVERLAY));
    window.set_overlay_icon(icon)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn apply(_: &WebviewWindow, _: bool) -> tauri::Result<()> {
    Ok(())
}

/// Windows shows the overlay at 16 pixels and scales it up on dense displays.
#[cfg(any(windows, test))]
const OVERLAY: u32 = 32;

/// The overlay as RGBA rows: a white up arrow on a disc in the default theme's action colour.
/// Drawn here so the app needs no image file and no decoder for it.
#[cfg(any(windows, test))]
fn overlay() -> Vec<u8> {
    const DISC: [u32; 3] = [0x31, 0x5F, 0x83];
    // Samples along each side of a pixel, which smooth the edges.
    const FINE: u32 = 4;
    let side = (OVERLAY * FINE) as f32;
    // A sample's place on an axis that runs from -1 to 1 across the image.
    let place = |pixel: u32, sample: u32| ((pixel * FINE + sample) as f32 + 0.5) / side * 2.0 - 1.0;
    let mut pixels = Vec::with_capacity((OVERLAY * OVERLAY * 4) as usize);
    for row in 0..OVERLAY {
        for column in 0..OVERLAY {
            let (mut disc, mut arrow) = (0u32, 0u32);
            for sample in 0..FINE * FINE {
                let (x, y) = (place(column, sample % FINE), place(row, sample / FINE));
                if x * x + y * y <= 1.0 {
                    disc += 1;
                    arrow += u32::from(in_arrow(x, y));
                }
            }
            let mix = |colour: u32| ((colour * (disc - arrow) + 255 * arrow) / disc.max(1)) as u8;
            pixels.extend([
                mix(DISC[0]),
                mix(DISC[1]),
                mix(DISC[2]),
                (255 * disc / (FINE * FINE)) as u8,
            ]);
        }
    }
    pixels
}

/// The arrow on axes from -1 to 1 with y pointing down: a head whose tip is at the top, over a
/// stem.
#[cfg(any(windows, test))]
fn in_arrow(x: f32, y: f32) -> bool {
    const REACH: f32 = 0.55;
    const STEM: f32 = 0.18;
    let head = (-REACH..=0.0).contains(&y) && x.abs() <= y + REACH;
    let stem = (0.0..=REACH).contains(&y) && x.abs() <= STEM;
    head || stem
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixel(pixels: &[u8], column: u32, row: u32) -> [u8; 4] {
        let at = ((row * OVERLAY + column) * 4) as usize;
        pixels[at..at + 4].try_into().unwrap()
    }

    #[test]
    fn overlay_is_a_white_arrow_on_a_disc_with_clear_corners() {
        let pixels = overlay();
        assert_eq!(pixels.len(), (OVERLAY * OVERLAY * 4) as usize);
        for (column, row) in [(0, 0), (OVERLAY - 1, 0), (0, OVERLAY - 1)] {
            assert_eq!(pixel(&pixels, column, row)[3], 0);
        }
        // Beside the stem, on the stem, and in the head under its tip.
        assert_eq!(pixel(&pixels, 4, 22), [0x31, 0x5F, 0x83, 255]);
        assert_eq!(pixel(&pixels, 16, 22), [255, 255, 255, 255]);
        assert_eq!(pixel(&pixels, 16, 11), [255, 255, 255, 255]);
        // The tip points up: the head is wide where it meets the stem and gone above the tip.
        assert_eq!(pixel(&pixels, 10, 15), [255, 255, 255, 255]);
        assert_eq!(pixel(&pixels, 16, 4), [0x31, 0x5F, 0x83, 255]);
    }
}
