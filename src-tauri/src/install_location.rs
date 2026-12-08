//! Moving the macOS app into the Applications folder when it runs from anywhere else: the disk
//! image, the read-only copy macOS makes of an app opened from the download folder, a folder the
//! user dragged it to, or a second copy Finder named "DachsTerm 2.app". Updates replace only the
//! app that is running, so a copy elsewhere stays behind while another copy is updated. Windows
//! installs through its installer, so there the app never asks.
use crate::storage::Result;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

/// Lets an integration test stand in a folder of its own for /Applications. Debug builds move
/// nothing without it, so a development run never offers to move the build.
#[cfg(debug_assertions)]
const TEST_APPLICATIONS: &str = "DACHSTERM_TEST_APPLICATIONS";

/// The app runs from a place it should be moved out of.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Misplaced {
    /// The running app bundle.
    source: String,
    /// An app with the same name is in the Applications folder already and the move replaces it.
    replaces: bool,
    /// That app's version, when its Info.plist says.
    installed_version: Option<String>,
}

/// The running bundle when it should move to `target`. Apps the user keeps in their own
/// `~/Applications` stay where they are. Pure, for tests.
fn misplaced_bundle(exe: &Path, target: &Path, home: Option<&Path>) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let bundle = macos.parent()?.parent()?;
    if macos.file_name()? != "MacOS" || bundle.extension()? != "app" {
        return None;
    }
    if bundle == target || home.is_some_and(|home| bundle.starts_with(home.join("Applications"))) {
        return None;
    }
    Some(bundle.to_path_buf())
}

/// Whether the source is a copy macOS made or a disk image, which cannot or need not be trashed.
/// Pure, for tests.
fn temporary_source(bundle: &Path) -> bool {
    bundle.starts_with("/Volumes") || bundle.to_string_lossy().contains("/AppTranslocation/")
}

fn applications() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    return std::env::var_os(TEST_APPLICATIONS).map(PathBuf::from);
    #[cfg(not(debug_assertions))]
    Some(PathBuf::from("/Applications"))
}

fn misplaced(app: &AppHandle) -> Option<(PathBuf, PathBuf)> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let name = app.config().product_name.as_deref().unwrap_or("DachsTerm");
    let target = applications()?.join(format!("{name}.app"));
    let exe = std::env::current_exe().ok()?;
    let bundle = misplaced_bundle(&exe, &target, dirs::home_dir().as_deref())?;
    Some((bundle, target))
}

/// Where the app runs, when it should be moved. Nothing on Windows, nor in development builds
/// unless a test names its own Applications folder.
#[tauri::command]
pub async fn install_location_status(app: AppHandle) -> Result<Option<Misplaced>> {
    let Some((source, target)) = misplaced(&app) else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let replaces = target.exists();
        Misplaced {
            source: source.display().to_string(),
            replaces,
            installed_version: replaces
                .then(|| platform::bundle_version(&target))
                .flatten(),
        }
    })
    .await
    .map(Some)
    .map_err(|e| e.to_string())
}

/// Copies the running app into the Applications folder, replacing the app there, trashes the
/// copy it ran from when that is an ordinary folder, and starts the moved app. A failed copy
/// leaves both apps as they were.
#[tauri::command]
pub async fn install_location_move(app: AppHandle) -> Result<()> {
    let Some((source, target)) = misplaced(&app) else {
        return Err(
            crate::ui_text::MessageKey::NATIVE_INSTALL_LOCATION_ALREADY_IN_APPLICATIONS.into(),
        );
    };
    let moved = tauri::async_runtime::spawn_blocking({
        let (source, target) = (source.clone(), target.clone());
        move || platform::replace(&source, &target)
    })
    .await
    .map_err(|e| e.to_string())?;
    moved?;
    // A test's copy is not sent to the user's Trash.
    if !temporary_source(&source) && !cfg!(debug_assertions) {
        // The copy in Applications is what runs from now on; a leftover is only a duplicate.
        let _ = tauri::async_runtime::spawn_blocking(move || platform::trash(&source)).await;
    }
    platform::relaunch(&app, &target).await
}

#[cfg(target_os = "macos")]
mod platform {
    use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
    use std::{io, path::Path, process::Command};
    use tauri::{AppHandle, Manager};

    pub fn bundle_version(bundle: &Path) -> Option<String> {
        use objc2_foundation::{NSBundle, NSString};
        let bundle = NSBundle::bundleWithPath(&NSString::from_str(bundle.to_str()?))?;
        let value =
            bundle.objectForInfoDictionaryKey(&NSString::from_str("CFBundleShortVersionString"))?;
        Some(value.downcast_ref::<NSString>()?.to_string())
    }

    fn failed(error: io::Error) -> String {
        if error.kind() == io::ErrorKind::PermissionDenied {
            Msg::NATIVE_INSTALL_LOCATION_NO_PERMISSION.into()
        } else {
            Msg::NATIVE_INSTALL_LOCATION_COPY_FAILED.format(&[("value1", &error)])
        }
    }

    /// Copies into a hidden name beside the target first, so the old app is replaced only by a
    /// complete copy. `ditto` keeps the signature, extended attributes and symbolic links.
    pub fn replace(source: &Path, target: &Path) -> Result<()> {
        let folder = target
            .parent()
            .ok_or_else(|| failed(io::ErrorKind::NotFound.into()))?;
        let pid = std::process::id();
        let staging = folder.join(format!(".DachsTerm-moving-{pid}.app"));
        let old = folder.join(format!(".DachsTerm-replaced-{pid}.app"));
        let _ = std::fs::remove_dir_all(&staging);
        // `ditto` reports a folder it cannot write to only in its own words, so ask first.
        let probe = folder.join(format!(".DachsTerm-probe-{pid}"));
        std::fs::create_dir(&probe).map_err(failed)?;
        let _ = std::fs::remove_dir(&probe);
        let status = Command::new("/usr/bin/ditto")
            .arg(source)
            .arg(&staging)
            .status()
            .map_err(failed)?;
        if !status.success() {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(failed(io::Error::other(format!("ditto {status}"))));
        }
        if let Err(error) = clear_quarantine(&staging) {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(failed(error));
        }
        let had_target = target.exists();
        if had_target && let Err(error) = std::fs::rename(target, &old) {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(failed(error));
        }
        if let Err(error) = std::fs::rename(&staging, target) {
            if had_target {
                let _ = std::fs::rename(&old, target);
            }
            let _ = std::fs::remove_dir_all(&staging);
            return Err(failed(error));
        }
        if had_target {
            let _ = std::fs::remove_dir_all(&old);
        }
        Ok(())
    }

    /// macOS runs a quarantined app that Finder did not move from a random read-only copy, so a
    /// copy that kept the flag would ask to move again on every start. The running app has passed
    /// Gatekeeper already. `ditto --noqtn` still copies the flag, so it is removed here.
    fn clear_quarantine(path: &Path) -> io::Result<()> {
        use std::os::unix::ffi::OsStrExt;
        let name = std::ffi::CString::new(path.as_os_str().as_bytes())?;
        // SAFETY: both strings are NUL-terminated and outlive the call.
        let removed = unsafe {
            libc::removexattr(
                name.as_ptr(),
                c"com.apple.quarantine".as_ptr(),
                libc::XATTR_NOFOLLOW,
            )
        };
        if removed != 0 {
            let error = io::Error::last_os_error();
            if error.raw_os_error() != Some(libc::ENOATTR) {
                return Err(error);
            }
        }
        if std::fs::symlink_metadata(path)?.is_dir() {
            for entry in std::fs::read_dir(path)? {
                clear_quarantine(&entry?.path())?;
            }
        }
        Ok(())
    }

    pub fn trash(bundle: &Path) {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let url = NSURL::fileURLWithPath(&NSString::from_str(&bundle.to_string_lossy()));
        let _ = NSFileManager::defaultManager().trashItemAtURL_resultingItemURL_error(&url, None);
    }

    /// Closes every session the way quitting does, then starts the moved app once this process
    /// has let go of the instance lock.
    pub async fn relaunch(app: &AppHandle, target: &Path) -> Result<()> {
        let state = app.state::<AppState>();
        if state
            .closing
            .swap(true, std::sync::atomic::Ordering::SeqCst)
        {
            return Ok(());
        }
        crate::finish_sessions(app.clone()).await;
        let _ = state.instance_lock.unlock();
        // -n: without it LaunchServices brings this still running app to the front instead.
        let mut open = Command::new("/usr/bin/open");
        open.arg("-n");
        // LaunchServices starts the app without this process's environment, so a test's data
        // folder and stand-in Applications folder are passed on.
        #[cfg(debug_assertions)]
        for name in ["DACHSTERM_TEST_DATA_DIR", super::TEST_APPLICATIONS] {
            if let Ok(value) = std::env::var(name) {
                open.arg("--env").arg(format!("{name}={value}"));
            }
        }
        open.arg(target)
            .spawn()
            .map_err(|_| String::from(Msg::NATIVE_INSTALL_LOCATION_RELAUNCH_FAILED))?;
        app.exit(0);
        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use crate::{storage::Result, ui_text::MessageKey as Msg};
    use std::path::Path;
    use tauri::AppHandle;

    // `misplaced` is always None here, so the commands never reach these.
    pub fn bundle_version(_: &Path) -> Option<String> {
        None
    }
    pub fn replace(_: &Path, _: &Path) -> Result<()> {
        Err(Msg::NATIVE_INSTALL_LOCATION_ALREADY_IN_APPLICATIONS.into())
    }
    pub fn trash(_: &Path) {}
    pub async fn relaunch(_: &AppHandle, _: &Path) -> Result<()> {
        Err(Msg::NATIVE_INSTALL_LOCATION_ALREADY_IN_APPLICATIONS.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TARGET: &str = "/Applications/DachsTerm.app";
    const HOME: &str = "/Users/me";

    fn check(exe: &str) -> Option<PathBuf> {
        misplaced_bundle(Path::new(exe), Path::new(TARGET), Some(Path::new(HOME)))
    }

    #[test]
    fn the_installed_app_and_user_applications_stay() {
        assert_eq!(
            check("/Applications/DachsTerm.app/Contents/MacOS/dachsterm"),
            None
        );
        assert_eq!(
            check("/Users/me/Applications/DachsTerm.app/Contents/MacOS/dachsterm"),
            None
        );
        // Not an app bundle: a bare binary from the build folder.
        assert_eq!(check("/Users/me/dachsterm/target/release/dachsterm"), None);
    }

    #[test]
    fn copies_elsewhere_move() {
        for exe in [
            "/Volumes/DachsTerm/DachsTerm.app/Contents/MacOS/dachsterm",
            "/private/var/folders/x/T/AppTranslocation/1234/d/DachsTerm.app/Contents/MacOS/dachsterm",
            "/Users/me/Downloads/DachsTerm.app/Contents/MacOS/dachsterm",
            "/Applications/DachsTerm 2.app/Contents/MacOS/dachsterm",
            // Path::starts_with compares whole components, so this is not ~/Applications.
            "/Users/me/ApplicationsOld/DachsTerm.app/Contents/MacOS/dachsterm",
        ] {
            let bundle = check(exe).expect(exe);
            assert!(bundle.to_string_lossy().ends_with(".app"), "{exe}");
        }
    }

    #[test]
    fn only_ordinary_folders_are_trashed() {
        assert!(temporary_source(Path::new(
            "/Volumes/DachsTerm/DachsTerm.app"
        )));
        assert!(temporary_source(Path::new(
            "/private/var/folders/x/T/AppTranslocation/1234/d/DachsTerm.app"
        )));
        assert!(!temporary_source(Path::new(
            "/Users/me/Downloads/DachsTerm.app"
        )));
        assert!(!temporary_source(Path::new(
            "/Applications/DachsTerm 2.app"
        )));
    }
}
