//! Whether the OS lets this app show notifications. macOS asks the user once, with a banner that
//! hides itself after a few seconds, and the notification plugin reports nothing when macOS drops a
//! notification, so the settings read the answer here and offer to ask again or open the OS page.
use crate::storage::Result;
use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Permission {
    Allowed,
    Denied,
    /// The user has not answered yet. The next notification asks again.
    NotAsked,
    /// Not checked: another OS, or a macOS run outside an app bundle such as `tauri dev`.
    Unknown,
}

/// `UNAuthorizationStatus`: not determined, denied, authorized, provisional, ephemeral.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn from_status(raw: isize) -> Permission {
    match raw {
        0 => Permission::NotAsked,
        1 => Permission::Denied,
        // Provisional delivers to the notification center only, which still shows each one there.
        2..=4 => Permission::Allowed,
        _ => Permission::Unknown,
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{Permission, from_status};
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSBundle, NSError};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNNotificationSettings, UNUserNotificationCenter,
    };
    use std::ptr::NonNull;
    use std::sync::mpsc;
    use std::time::Duration;

    /// The settings answer at once; this only bounds a center that never calls back.
    const READ_TIMEOUT: Duration = Duration::from_secs(5);
    /// The user answers on a banner that moves to the notification center, so this can be long.
    const ANSWER_TIMEOUT: Duration = Duration::from_secs(120);

    /// `currentNotificationCenter` raises an exception in a process that is not an app bundle.
    fn bundled() -> bool {
        let bundle = NSBundle::mainBundle();
        bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
    }

    pub fn permission() -> Permission {
        if !bundled() {
            return Permission::Unknown;
        }
        let (sender, receiver) = mpsc::sync_channel(1);
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: the center passes a valid settings object for the call's duration.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let _ = sender.try_send(status.0);
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .getNotificationSettingsWithCompletionHandler(&block);
        receiver
            .recv_timeout(READ_TIMEOUT)
            .map_or(Permission::Unknown, from_status)
    }

    /// Asks macOS to show its question. Already answered, it returns the answer without asking.
    pub fn request() -> Permission {
        if !bundled() {
            return Permission::Unknown;
        }
        let (sender, receiver) = mpsc::sync_channel(1);
        let block = RcBlock::new(move |_granted: Bool, _error: *mut NSError| {
            let _ = sender.try_send(());
        });
        let options = UNAuthorizationOptions::Alert
            | UNAuthorizationOptions::Sound
            | UNAuthorizationOptions::Badge;
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(options, &block);
        // Unanswered by the deadline, the state is still worth reporting.
        let _ = receiver.recv_timeout(ANSWER_TIMEOUT);
        permission()
    }

    pub fn open_settings() -> std::result::Result<(), String> {
        let id = NSBundle::mainBundle()
            .bundleIdentifier()
            .map(|id| id.to_string())
            .unwrap_or_default();
        let page =
            format!("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id={id}");
        // An absolute path: an app started from Finder has a minimal PATH.
        std::process::Command::new("/usr/bin/open")
            .arg(page)
            .status()
            .ok()
            .filter(|status| status.success())
            .map(|_| ())
            .ok_or_else(|| {
                crate::ui_text::MessageKey::NATIVE_NOTIFICATION_PERMISSION_COULD_NOT_OPEN_SYSTEM_SETTINGS
                    .to_string()
            })
    }
}

/// The center answers through a callback this waits for, so it runs on a blocking thread.
#[cfg(target_os = "macos")]
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T> {
    use std::error::Error;
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| {
            error
                .source()
                .map_or(error.to_string(), ToString::to_string)
        })
}

#[tauri::command]
pub async fn notification_permission() -> Result<Permission> {
    #[cfg(target_os = "macos")]
    return blocking(mac::permission).await;
    #[cfg(not(target_os = "macos"))]
    Ok(Permission::Unknown)
}

#[tauri::command]
pub async fn notification_permission_request() -> Result<Permission> {
    #[cfg(target_os = "macos")]
    return blocking(mac::request).await;
    #[cfg(not(target_os = "macos"))]
    Ok(Permission::Unknown)
}

#[tauri::command]
pub async fn notification_settings_open() -> Result<()> {
    #[cfg(target_os = "macos")]
    return blocking(mac::open_settings).await?;
    // The settings only offer this where the permission was read, which is macOS alone.
    #[cfg(not(target_os = "macos"))]
    Err(crate::ui_text::MessageKey::NATIVE_NOTIFICATION_PERMISSION_NOT_AVAILABLE_ON_THIS_OS.into())
}

#[cfg(test)]
mod tests {
    use super::{Permission, from_status};

    #[test]
    fn reads_each_authorization_status() {
        assert_eq!(from_status(0), Permission::NotAsked);
        assert_eq!(from_status(1), Permission::Denied);
        for allowed in 2..=4 {
            assert_eq!(from_status(allowed), Permission::Allowed);
        }
        assert_eq!(from_status(5), Permission::Unknown);
        assert_eq!(from_status(-1), Permission::Unknown);
    }

    #[test]
    fn names_the_states_for_the_settings() {
        let names = [
            Permission::Allowed,
            Permission::Denied,
            Permission::NotAsked,
            Permission::Unknown,
        ]
        .map(|permission| serde_json::to_string(&permission).unwrap());
        assert_eq!(
            names,
            [
                r#""allowed""#,
                r#""denied""#,
                r#""notAsked""#,
                r#""unknown""#
            ]
        );
    }
}
