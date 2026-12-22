//! App updates (CG.6): finding a newer release, fetching its signed package, and restarting into
//! it. The web view gets none of the updater plugin's own commands. These commands keep the
//! setting that turns the automatic check off, and they close every session before the app is
//! replaced, the way quitting does.
//!
//! A build without the release public key (`plugins.updater.pubkey`) never checks: a package can
//! only be trusted through that key, and the key is set only for release builds.
use crate::ui_text::MessageKey as Msg;
use crate::{AppState, storage::Result};
use serde::Serialize;
use std::{
    path::Path,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

const AUTO_KEY: &str = "update.auto";
/// The release manifest is a small file. A check that has not answered by then has failed.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// The whole package download, which the plugin bounds with the same timeout as the check.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Default, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Phase {
    #[default]
    Idle,
    Checking,
    /// The last check found nothing newer. `checked` is in seconds since the epoch.
    Latest {
        checked: u64,
    },
    Available {
        version: String,
        notes: Option<String>,
        date: Option<String>,
    },
    Downloading {
        version: String,
        received: u64,
        total: Option<u64>,
    },
    /// Wait for the main window to check for unsaved work again after the download.
    Ready {
        version: String,
    },
    /// The package is verified and being put in place. The app restarts once it is.
    Installing {
        version: String,
    },
    Failed {
        message: String,
    },
}

impl Phase {
    fn busy(&self) -> bool {
        matches!(
            self,
            Phase::Checking | Phase::Downloading { .. } | Phase::Installing { .. }
        )
    }
    /// A newer version is known and not installed yet. The title bar says so, and so does the
    /// mark on the app's icon.
    fn pending(&self) -> bool {
        matches!(
            self,
            Phase::Available { .. }
                | Phase::Downloading { .. }
                | Phase::Ready { .. }
                | Phase::Installing { .. }
        )
    }
}

#[derive(Default)]
pub struct Updates(Mutex<UpdateState>);

#[derive(Default)]
struct UpdateState {
    phase: Phase,
    found: Option<Update>,
    /// The plugin has verified these bytes. They never travel through the webview.
    verified: Option<Vec<u8>>,
}

impl Updates {
    fn set(&self, phase: Phase) {
        self.0.lock().unwrap().phase = phase;
    }
    fn fail(&self, error: &Error) -> String {
        let message = describe(error);
        self.set(Phase::Failed {
            message: message.clone(),
        });
        message
    }
    /// A daily check must not replace a package the user has already downloaded.
    fn start_check(&self, automatic: bool) -> bool {
        let mut state = self.0.lock().unwrap();
        if state.phase.busy() || (automatic && matches!(state.phase, Phase::Ready { .. })) {
            return false;
        }
        *state = UpdateState {
            phase: Phase::Checking,
            ..Default::default()
        };
        true
    }
    fn start_download(&self, version: &str) -> Result<Update> {
        let mut state = self.0.lock().unwrap();
        if state.phase.busy() {
            return Err(Msg::NATIVE_UPDATES_UPDATE_CHECK_OR_INSTALLATION_IS.into());
        }
        if !matches!(&state.phase, Phase::Available { version: v, .. } if v == version) {
            return Err(Msg::NATIVE_UPDATES_NO_NEW_VERSION_AVAILABLE_FOR.into());
        }
        let update = state
            .found
            .clone()
            .ok_or_else(|| Msg::NATIVE_UPDATES_NO_NEW_VERSION_AVAILABLE_FOR.to_string())?;
        state.phase = Phase::Downloading {
            version: version.into(),
            received: 0,
            total: None,
        };
        Ok(update)
    }
    fn start_install(&self, version: &str) -> Result<(Update, Vec<u8>)> {
        let mut state = self.0.lock().unwrap();
        if state.phase.busy() {
            return Err(Msg::NATIVE_UPDATES_UPDATE_CHECK_OR_INSTALLATION_IS.into());
        }
        if !matches!(&state.phase, Phase::Ready { version: v } if v == version) {
            return Err(Msg::NATIVE_UPDATES_NO_NEW_VERSION_AVAILABLE_FOR.into());
        }
        let (Some(update), Some(bytes)) = (state.found.take(), state.verified.take()) else {
            return Err(Msg::NATIVE_UPDATES_NO_NEW_VERSION_AVAILABLE_FOR.into());
        };
        state.phase = Phase::Installing {
            version: version.into(),
        };
        Ok((update, bytes))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    current: String,
    /// Checks on start and once a day while the app stays open.
    auto: bool,
    /// Why this build cannot update itself, when it cannot.
    unavailable: Option<&'static str>,
    phase: Phase,
}

/// Why updating cannot work for this build or from where it runs. Pure, for tests.
fn unavailable(release: bool, pubkey: &str, exe: &Path) -> Option<&'static str> {
    if !release {
        return Some(Msg::NATIVE_UPDATES_DEVELOPMENT_BUILDS_DO_NOT_RECEIVE.text());
    }
    if pubkey.trim().is_empty() {
        return Some(Msg::NATIVE_UPDATES_THIS_BUILD_LACKS_THE_UPDATE.text());
    }
    if cfg!(target_os = "macos") {
        let path = exe.to_string_lossy();
        if !path.contains(".app/Contents/MacOS/") {
            return Some(Msg::NATIVE_UPDATES_CANNOT_UPDATE_WHILE_RUNNING_OUTSIDE.text());
        }
        // An unsigned app opened from the download folder runs from a read-only copy.
        if path.contains("/AppTranslocation/") {
            return Some(Msg::NATIVE_UPDATES_MACOS_IS_RUNNING_THE_APP.text());
        }
    }
    None
}

fn pubkey(app: &AppHandle) -> String {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|c| c.get("pubkey"))
        .and_then(|k| k.as_str())
        .unwrap_or_default()
        .to_string()
}

fn reason(app: &AppHandle) -> Option<&'static str> {
    let exe = std::env::current_exe().unwrap_or_default();
    unavailable(!cfg!(debug_assertions), &pubkey(app), &exe)
}

/// What to tell the user. The plugin's own messages are English and name its internals.
fn describe(error: &Error) -> String {
    match error {
        Error::Reqwest(_) | Error::Network(_) | Error::ReleaseNotFound => {
            Msg::NATIVE_UPDATES_FAILED_TO_CONNECT_TO_THE.into()
        }
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
            Msg::NATIVE_UPDATES_NO_FILE_AVAILABLE_FOR_THIS.into()
        }
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => {
            Msg::NATIVE_UPDATES_THE_DOWNLOADED_FILE_SIGNATURE_DOES.into()
        }
        Error::PreviousAppNotRestored(path) => {
            Msg::NATIVE_UPDATES_FAILED_TO_INSTALL_THE_NEW.format(&[("value1", &(path.display()))])
        }
        Error::TempDirNotOnSameMountPoint => {
            Msg::NATIVE_UPDATES_COULD_NOT_CREATE_A_TEMPORARY.into()
        }
        Error::AuthenticationFailed => {
            Msg::NATIVE_UPDATES_ADMIN_PERMISSION_WAS_DENIED_INSTALLATION.into()
        }
        Error::Io(e) if e.kind() == std::io::ErrorKind::ReadOnlyFilesystem => {
            Msg::NATIVE_UPDATES_RUNNING_FROM_A_READ_ONLY.into()
        }
        Error::Io(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            Msg::NATIVE_UPDATES_INSUFFICIENT_WRITE_PERMISSIONS_TO_THE.into()
        }
        _ => Msg::NATIVE_UPDATES_FAILED_TO_PROCESS_UPDATE_CURRENT.into(),
    }
}

fn read_auto(state: &AppState) -> Result<bool> {
    match state.store.setting(AUTO_KEY)?.as_str() {
        "null" => Ok(true),
        "true" => Ok(true),
        "false" => Ok(false),
        _ => Err(Msg::NATIVE_UPDATES_UPDATE_CONFIGURATION_IS_CORRUPTED_PLEASE.into()),
    }
}

async fn status(app: &AppHandle) -> Result<UpdateStatus> {
    let handle = app.clone();
    let auto = tauri::async_runtime::spawn_blocking(move || read_auto(&handle.state()))
        .await
        .map_err(|_| Msg::NATIVE_UPDATES_FAILED_TO_READ_UPDATE_CONFIGURATION.to_string())??;
    Ok(UpdateStatus {
        current: app.package_info().version.to_string(),
        auto,
        unavailable: reason(app),
        phase: app.state::<Updates>().0.lock().unwrap().phase.clone(),
    })
}

fn updater(app: &AppHandle) -> std::result::Result<tauri_plugin_updater::Updater, Error> {
    let builder = app.updater_builder().timeout(DOWNLOAD_TIMEOUT);
    // The installer replaces the running app, so the plugin exits right after starting it. Sessions
    // close first, as on quit. This thread is the blocking one `update_install` runs `install` on.
    #[cfg(windows)]
    let builder = {
        let app = app.clone();
        builder.on_before_exit(move || {
            tauri::async_runtime::block_on(crate::finish_sessions(app.clone()));
            crate::desktop_files::clear_fetched(&app.state::<AppState>().directory);
        })
    };
    builder.build()
}

/// Brings the mark on the app's icon in line with the phase a command left.
fn mark(app: &AppHandle) {
    let pending = app.state::<Updates>().0.lock().unwrap().phase.pending();
    crate::update_mark::show(app, pending);
}

#[tauri::command]
pub async fn update_status(app: AppHandle) -> Result<UpdateStatus> {
    status(&app).await
}

#[tauri::command]
pub async fn update_auto_set(app: AppHandle, on: bool) -> Result<UpdateStatus> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<AppState>();
        let _guard = state.mutation.lock().unwrap();
        state
            .store
            .set_setting(AUTO_KEY, if on { "true" } else { "false" })
    })
    .await
    .map_err(|_| Msg::NATIVE_UPDATES_FAILED_TO_SAVE_UPDATE_CONFIGURATION.to_string())??;
    status(&app).await
}

/// `automatic` is the check the app makes on its own, which the setting can turn off. A check the
/// user asks for always runs.
#[tauri::command]
pub async fn update_check(app: AppHandle, automatic: bool) -> Result<UpdateStatus> {
    let checked = check(&app, automatic).await;
    mark(&app);
    checked
}

async fn check(app: &AppHandle, automatic: bool) -> Result<UpdateStatus> {
    let current = status(app).await?;
    if (automatic && !current.auto) || current.unavailable.is_some() {
        return Ok(current);
    }
    let updates = app.state::<Updates>();
    if !updates.start_check(automatic) {
        return Ok(current);
    }
    let found = match updater(app) {
        Ok(updater) => tokio::time::timeout(CHECK_TIMEOUT, updater.check())
            .await
            .unwrap_or(Err(Error::Network("timeout".into()))),
        Err(e) => Err(e),
    };
    match found {
        Ok(Some(update)) => {
            let mut state = updates.0.lock().unwrap();
            state.phase = Phase::Available {
                version: update.version.clone(),
                notes: update.body.clone().filter(|b| !b.trim().is_empty()),
                date: update.date.map(|d| d.to_string()),
            };
            state.found = Some(update);
        }
        Ok(None) => {
            let checked = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_secs());
            updates.set(Phase::Latest { checked });
        }
        Err(e) => updates.set(Phase::Failed {
            message: describe(&e),
        }),
    }
    status(app).await
}

/// Downloading may take minutes. Do not commit to restarting while the user can still edit.
#[tauri::command]
pub async fn update_download(app: AppHandle, version: String) -> Result<()> {
    let downloaded = download(&app, version).await;
    mark(&app);
    downloaded
}

async fn download(app: &AppHandle, version: String) -> Result<()> {
    if let Some(reason) = reason(app) {
        return Err(reason.into());
    }
    let updates = app.state::<Updates>();
    let update = updates.start_download(&version)?;
    let mut received = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                updates.set(Phase::Downloading {
                    version: version.clone(),
                    received,
                    total,
                });
            },
            || {},
        )
        .await
        .map_err(|e| updates.fail(&e))?;
    let mut state = updates.0.lock().unwrap();
    state.verified = Some(bytes);
    state.phase = Phase::Ready { version };
    Ok(())
}

/// Only install the verified package the main window just approved. On Windows the installer
/// takes over. On macOS the new bundle is in place before any session closes.
#[tauri::command]
pub async fn update_install(app: AppHandle, version: String) -> Result<()> {
    let installed = install(&app, version).await;
    mark(&app);
    installed
}

async fn install(app: &AppHandle, version: String) -> Result<()> {
    if let Some(reason) = reason(app) {
        return Err(reason.into());
    }
    let updates = app.state::<Updates>();
    let (update, bytes) = updates.start_install(&version)?;
    let installed = tauri::async_runtime::spawn_blocking(move || update.install(bytes)).await;
    match installed {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(updates.fail(&e)),
        Err(_) => {
            let message = Msg::NATIVE_UPDATES_UPDATE_INSTALLATION_WAS_INTERRUPTED_CURRENT.text();
            updates.set(Phase::Failed {
                message: message.into(),
            });
            return Err(message.into());
        }
    }
    let state = app.state::<AppState>();
    if state
        .closing
        .swap(true, std::sync::atomic::Ordering::SeqCst)
    {
        // Quitting already closes everything; the new version starts on the next launch.
        return Ok(());
    }
    crate::finish_sessions(app.clone()).await;
    // The new process takes the lock while this one is still exiting.
    let _ = state.instance_lock.unlock();
    app.request_restart();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=";

    #[test]
    fn debug_builds_and_missing_keys_never_update() {
        let exe = Path::new("/Applications/DachsTerm.app/Contents/MacOS/dachsterm");
        assert!(unavailable(false, KEY, exe).is_some());
        assert!(unavailable(true, "", exe).is_some());
        assert!(unavailable(true, "  ", exe).is_some());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_updates_only_an_app_it_can_replace() {
        let ok = |p: &str| unavailable(true, KEY, Path::new(p)).is_none();
        assert!(ok("/Applications/DachsTerm.app/Contents/MacOS/dachsterm"));
        assert!(ok(
            "/Users/me/Applications/DachsTerm.app/Contents/MacOS/dachsterm"
        ));
        assert!(!ok("/Users/me/dev/target/release/dachsterm"));
        assert!(!ok(
            "/private/var/folders/x/T/AppTranslocation/1234/d/DachsTerm.app/Contents/MacOS/dachsterm"
        ));
    }

    #[cfg(windows)]
    #[test]
    fn windows_release_with_a_key_updates() {
        let exe = Path::new(r"C:\Users\me\AppData\Local\DachsTerm\dachsterm.exe");
        assert!(unavailable(true, KEY, exe).is_none());
    }

    #[test]
    fn only_a_running_check_or_install_blocks_another() {
        let updates = Updates::default();
        assert!(updates.start_check(true));
        assert!(!updates.start_check(false));
        updates.set(Phase::Failed {
            message: String::new(),
        });
        assert!(updates.start_check(false));
        updates.set(Phase::Installing {
            version: "1.0.0".into(),
        });
        assert!(!updates.start_check(false));
    }

    #[test]
    fn pending_package_survives_automatic_checks_and_rejects_other_versions() {
        let updates = Updates::default();
        assert!(updates.start_install("1.0.0").is_err());
        updates.set(Phase::Ready {
            version: "1.0.0".into(),
        });
        updates.0.lock().unwrap().verified = Some(vec![1]);
        assert!(!updates.start_check(true));
        assert!(updates.start_install("2.0.0").is_err());
        assert!(updates.0.lock().unwrap().verified.is_some());
        assert!(updates.start_check(false));
        assert!(updates.0.lock().unwrap().verified.is_none());
    }

    #[test]
    fn the_icon_is_marked_from_finding_a_version_until_it_is_installed() {
        let version = || String::from("1.0.0");
        let pending = [
            Phase::Available {
                version: version(),
                notes: None,
                date: None,
            },
            Phase::Downloading {
                version: version(),
                received: 0,
                total: None,
            },
            Phase::Ready { version: version() },
            Phase::Installing { version: version() },
        ];
        assert!(pending.iter().all(Phase::pending));
        let quiet = [
            Phase::Idle,
            Phase::Checking,
            Phase::Latest { checked: 0 },
            Phase::Failed {
                message: String::new(),
            },
        ];
        assert!(!quiet.iter().any(Phase::pending));
    }

    #[test]
    fn signature_failures_say_the_current_version_stays() {
        let message = describe(&Error::SignedVersionMismatch {
            signed: "0.5.1".into(),
            announced: "0.5.2".into(),
        });
        assert!(message.contains("서명"));
    }
}
