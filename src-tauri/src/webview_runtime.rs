//! The oldest WebView2 Runtime the page is built for. The runtime is updated apart from Windows,
//! so a PC that cannot reach the update service keeps the one its Windows image came with. There
//! the styles and scripts the page relies on are dropped without an error. The app still starts
//! and says at startup why the screen may look wrong.
//!
//! Windows only: macOS draws with the system's WKWebView, whose age the bundle's minimum macOS
//! version already bounds.

/// The page's build target (Vite's default, Chromium 111) and the newest style it needs
/// (`color-mix`). Raise it together with either.
use crate::ui_text::MessageKey as Msg;
const MINIMUM: u32 = 111;

/// The runtime's major version, when it is older than the page needs.
fn outdated(version: &str) -> Option<u32> {
    let major = version.split('.').next()?.trim().parse().ok()?;
    (major < MINIMUM).then_some(major)
}

/// Tells the user without holding up startup. The thread ends when the message is closed.
pub fn warn_if_outdated() {
    let Some(major) = tauri::webview_version().ok().as_deref().and_then(outdated) else {
        return;
    };
    std::thread::spawn(move || {
        rfd::MessageDialog::new()
            .set_title(Msg::NATIVE_WEBVIEW_RUNTIME_WEBVIEW2_RUNTIME_UPDATE_REQUIRED.text())
            .set_description(
                Msg::NATIVE_WEBVIEW_RUNTIME_THE_MICROSOFT_EDGE_WEBVIEW2_RUNTIME
                    .format(&[("major", &major), ("MINIMUM", &MINIMUM)]),
            )
            .set_level(rfd::MessageLevel::Warning)
            .show();
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_runtime_older_than_the_build_target_is_reported() {
        assert_eq!(outdated("100.0.1185.36"), Some(100));
        assert_eq!(outdated("110.0.1587.69"), Some(110));
        assert_eq!(outdated("111.0.1661.41"), None);
        assert_eq!(outdated("157.0.4341.60"), None);
        // An unreadable version is not reported: the warning must not appear by mistake.
        assert_eq!(outdated(""), None);
        assert_eq!(outdated("canary"), None);
    }
}
