//! Saves a clipboard image as a file on this PC so a program in a local tab can read it from the
//! typed path. Programs read the clipboard in their own ways or not at all (Claude Code on Windows
//! answers Alt+V, not Ctrl+V; a program in WSL cannot read it), while every one of them takes a path.
//!
//! The folder is under the user's temporary folder, which WSL also reaches through `/mnt`. Files
//! are named like the server uploads and removed after the same time.
use crate::prompt_files::{KEEP_SECONDS, clipboard_png, is_stored_name, now, stored_name};
use crate::storage::Result;
use crate::ui_text::MessageKey as Msg;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

const FOLDER: &str = "dachsterm-prompt";
const CLIPBOARD_NAME: &str = "clipboard.png";

fn failed() -> String {
    Msg::NATIVE_PROMPT_FILES_CANNOT_SAVE_CLIPBOARD_IMAGE.into()
}

fn folder(base: &Path) -> Result<PathBuf> {
    let folder = base.join(FOLDER);
    if let Err(error) = fs::create_dir(&folder)
        && error.kind() != std::io::ErrorKind::AlreadyExists
    {
        return Err(failed());
    }
    // A link here could send the image anywhere, and another user's folder is not ours to fill.
    let meta = fs::symlink_metadata(&folder).map_err(|_| failed())?;
    if !meta.is_dir() {
        return Err(failed());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).map_err(|_| failed())?;
    }
    Ok(folder)
}

/// Failing to clean up never fails the paste. Only names this app makes are removed.
fn remove_old(folder: &Path, now: SystemTime) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str().filter(|name| is_stored_name(name)) else {
            continue;
        };
        let old = entry.metadata().is_ok_and(|meta| {
            meta.is_file()
                && meta.modified().is_ok_and(|time| {
                    now.duration_since(time)
                        .is_ok_and(|age| age > Duration::from_secs(KEEP_SECONDS))
                })
        });
        if old {
            let _ = fs::remove_file(folder.join(name));
        }
    }
}

fn save(base: &Path, png: &[u8]) -> Result<PathBuf> {
    let folder = folder(base)?;
    remove_old(&folder, SystemTime::now());
    let random = uuid::Uuid::new_v4().simple().to_string();
    let path = folder.join(stored_name(CLIPBOARD_NAME, now(), &random[..8]));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|_| failed())?;
    if file.write_all(png).and_then(|()| file.sync_all()).is_err() {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(failed());
    }
    Ok(path)
}

/// The saved image's path, or nothing when the clipboard holds no image.
#[tauri::command]
pub async fn prompt_clipboard_save() -> Result<Option<String>> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(png) = clipboard_png()? else {
            return Ok(None);
        };
        let path = save(&std::env::temp_dir(), &png)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|_| failed())?
}

#[cfg(test)]
mod tests {
    use super::{FOLDER, KEEP_SECONDS, remove_old, save};
    use std::{
        fs,
        time::{Duration, SystemTime},
    };

    #[test]
    fn saves_each_image_as_a_new_file_in_the_folder() {
        let base = tempfile::tempdir().unwrap();
        let first = save(base.path(), b"one").unwrap();
        let second = save(base.path(), b"two").unwrap();
        assert_ne!(first, second);
        assert_eq!(first.parent().unwrap(), base.path().join(FOLDER));
        assert!(first.to_string_lossy().ends_with("-clipboard.png"));
        assert_eq!(fs::read(&first).unwrap(), b"one");
        assert_eq!(fs::read(&second).unwrap(), b"two");
    }

    #[test]
    fn refuses_a_file_where_the_folder_goes() {
        let base = tempfile::tempdir().unwrap();
        fs::write(base.path().join(FOLDER), b"").unwrap();
        assert!(save(base.path(), b"png").is_err());
    }

    #[test]
    fn removes_only_its_own_old_files() {
        let base = tempfile::tempdir().unwrap();
        let saved = save(base.path(), b"png").unwrap();
        let folder = saved.parent().unwrap();
        fs::write(folder.join("notes.txt"), b"mine").unwrap();
        let later = SystemTime::now() + Duration::from_secs(KEEP_SECONDS + 60);
        remove_old(folder, SystemTime::now());
        assert!(saved.exists());
        remove_old(folder, later);
        assert!(!saved.exists());
        assert!(folder.join("notes.txt").exists());
    }
}
