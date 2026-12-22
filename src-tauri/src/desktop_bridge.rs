//! Desktop actions the terminal needs. The web clipboard depends on user activation and differs
//! between WebView2 and WKWebView, and a webview has no way to open the system browser, so these
//! go through checked Rust commands instead of opening plugin permissions to the webview.
use crate::storage::Result;
use crate::ui_text::MessageKey as Msg;
use std::error::Error;

const MAX_CLIPBOARD_BYTES: usize = 1024 * 1024;
const MAX_URL_BYTES: usize = 2048;
const MAX_NOTIFICATION_TITLE_BYTES: usize = 512;
const MAX_NOTIFICATION_BODY_BYTES: usize = 1024;

/// Only plain web links. Rejects `file:`, UNC paths and links that hide a host behind user info.
fn check_url(url: &str) -> Result<()> {
    let invalid = || Msg::NATIVE_DESKTOP_BRIDGE_THIS_LINK_CANNOT_BE_OPENED.to_string();
    if url.len() > MAX_URL_BYTES || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(invalid());
    }
    let (scheme, rest) = url.split_once("://").ok_or_else(invalid)?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return Err(invalid());
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.is_empty() || authority.contains(['@', '\\']) {
        return Err(invalid());
    }
    Ok(())
}

#[tauri::command]
pub async fn clipboard_write_text(text: String) -> Result<()> {
    if text.len() > MAX_CLIPBOARD_BYTES {
        return Err(Msg::NATIVE_DESKTOP_BRIDGE_CONTENT_TO_COPY_EXCEEDS1MIB.into());
    }
    // Callers are user copies and OSC 52, which is limited to the focused pane in integrations.ts.
    tauri::async_runtime::spawn_blocking(move || {
        arboard::Clipboard::new()
            .and_then(|mut clipboard| clipboard.set_text(text))
            .map_err(|_| Msg::NATIVE_DESKTOP_BRIDGE_FAILED_TO_COPY_TO_CLIPBOARD.to_string())
    })
    .await
    .map_err(|error| {
        error
            .source()
            .map_or(error.to_string(), ToString::to_string)
    })?
}

/// The clipboard's text, empty when it holds none. Only the user's own paste calls it: WKWebView
/// answers `navigator.clipboard.readText()` with a "Paste" bubble of its own, or refuses it.
#[tauri::command]
pub async fn clipboard_read_text() -> Result<String> {
    let failed = || Msg::NATIVE_PROMPT_FILES_FAILED_TO_READ_CLIPBOARD.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let read = arboard::Clipboard::new().and_then(|mut clipboard| clipboard.get_text());
        match read {
            Ok(text) => Ok(text),
            Err(arboard::Error::ContentNotAvailable) => Ok(String::new()),
            Err(_) => Err(failed()),
        }
    })
    .await
    .map_err(|_| failed())?
}

#[tauri::command]
pub async fn url_open(url: String) -> Result<()> {
    check_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        open::that_detached(&url)
            .map_err(|_| Msg::NATIVE_DESKTOP_BRIDGE_UNABLE_TO_OPEN_BROWSER.to_string())
    })
    .await
    .map_err(|error| {
        error
            .source()
            .map_or(error.to_string(), ToString::to_string)
    })?
}

/// Both values are shortened in the frontend. These limits are for a call that skipped it.
fn check_notification(title: &str, body: &str) -> Result<()> {
    if title.is_empty()
        || title.len() > MAX_NOTIFICATION_TITLE_BYTES
        || body.len() > MAX_NOTIFICATION_BODY_BYTES
    {
        return Err(Msg::NATIVE_DESKTOP_BRIDGE_NOTIFICATION_CONTENT_IS_INVALID.into());
    }
    Ok(())
}

#[tauri::command]
pub async fn notification_show(app: tauri::AppHandle, title: String, body: String) -> Result<()> {
    use tauri_plugin_notification::NotificationExt;
    check_notification(&title, &body)?;
    tauri::async_runtime::spawn_blocking(move || {
        let builder = app.notification().builder().title(title);
        let builder = if body.is_empty() {
            builder
        } else {
            builder.body(body)
        };
        builder
            .show()
            .map_err(|_| Msg::NATIVE_DESKTOP_BRIDGE_UNABLE_TO_DISPLAY_OS_NOTIFICATION.to_string())
    })
    .await
    .map_err(|error| {
        error
            .source()
            .map_or(error.to_string(), ToString::to_string)
    })?
}

#[cfg(test)]
mod tests {
    use super::{check_notification, check_url};

    #[test]
    fn bounds_notification_text() {
        assert!(check_notification("prod — 완료", "").is_ok());
        assert!(check_notification("", "body").is_err());
        assert!(check_notification(&"t".repeat(513), "").is_err());
        assert!(check_notification("t", &"b".repeat(1025)).is_err());
    }

    #[test]
    fn opens_only_plain_web_links() {
        for good in [
            "https://claude.ai/oauth/authorize?code=true&state=abc",
            "http://localhost:3000/",
            "HTTPS://example.com",
            "https://[::1]:8080/a",
            "https://example.com/a@b",
        ] {
            assert!(check_url(good).is_ok(), "{good}");
        }
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ms-settings://x",
            "https://",
            "https://user:pw@example.com/",
            "https://example.com@evil.example/",
            "https://a\\b/",
            "https://example.com/a b",
            "https://example.com/\u{7}",
            "\\\\server\\share",
            "example.com",
        ] {
            assert!(check_url(bad).is_err(), "{bad}");
        }
        assert!(check_url(&format!("https://example.com/{}", "a".repeat(2048))).is_err());
    }
}
