//! The setup on this PC's files directly, for Windows where no `sh` is assumed.

use super::{BACKUP, Found, Plan, RECORD, SETTINGS, SETTINGS_MAX, SetupError, Step};
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Reads `dir`, the Claude Code folder. `script_name` is the script the flavor writes.
pub fn probe(dir: &Path, script_name: &str) -> Result<Found, SetupError> {
    let text = dir.to_str().ok_or(SetupError::UnsupportedPath)?;
    let mut found = Found {
        dir: text.to_owned(),
        ..Found::default()
    };
    match read_limited(&dir.join(SETTINGS))? {
        Contents::Missing => {}
        Contents::TooLarge => found.settings_unreadable = true,
        Contents::Bytes(bytes) => found.settings = Some(bytes),
    }
    if let Contents::Bytes(bytes) = read_limited(&dir.join(RECORD))? {
        found.record = Some(bytes);
    }
    found.script = dir.join(script_name).is_file();
    Ok(found)
}

enum Contents {
    Missing,
    TooLarge,
    Bytes(Vec<u8>),
}

fn read_limited(path: &Path) -> Result<Contents, SetupError> {
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Contents::Missing),
        Err(_) => return Err(SetupError::ReadFailed),
    };
    if !file
        .metadata()
        .map_err(|_| SetupError::ReadFailed)?
        .is_file()
    {
        return Ok(Contents::TooLarge);
    }
    let mut bytes = Vec::new();
    file.take(SETTINGS_MAX as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| SetupError::ReadFailed)?;
    if bytes.len() > SETTINGS_MAX {
        return Ok(Contents::TooLarge);
    }
    Ok(Contents::Bytes(bytes))
}

/// Carries out `plan` in `dir` if `settings.json` is still what `found` read.
pub fn apply(dir: &Path, found: &Found, plan: &Plan) -> Result<(), SetupError> {
    let settings = dir.join(SETTINGS);
    let now = match read_limited(&settings)? {
        Contents::Missing => None,
        Contents::TooLarge => return Err(SetupError::ChangedMeanwhile),
        Contents::Bytes(bytes) => Some(bytes),
    };
    if now != found.settings {
        return Err(SetupError::ChangedMeanwhile);
    }
    fs::create_dir_all(dir).map_err(|_| SetupError::WriteFailed)?;
    if plan.backup {
        fs::copy(&settings, dir.join(BACKUP)).map_err(|_| SetupError::WriteFailed)?;
    }
    for step in &plan.steps {
        match step {
            Step::Write(name, bytes) => write(&dir.join(name), bytes)?,
            Step::Remove(name) => match fs::remove_file(dir.join(name)) {
                Err(error) if error.kind() != ErrorKind::NotFound => {
                    return Err(SetupError::WriteFailed);
                }
                _ => {}
            },
        }
    }
    Ok(())
}

/// Writes through a temporary file and a rename, keeping the file's permissions. A symbolic link
/// (a settings file kept with other dotfiles) stays a link: its target is written.
fn write(path: &Path, bytes: &[u8]) -> Result<(), SetupError> {
    let target: PathBuf = match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => {
            fs::canonicalize(path).map_err(|_| SetupError::WriteFailed)?
        }
        _ => path.to_owned(),
    };
    let mut temp = target.clone().into_os_string();
    temp.push(".dachsterm-tmp");
    let temp = PathBuf::from(temp);
    let failed = |_| SetupError::WriteFailed;
    fs::write(&temp, bytes).map_err(failed)?;
    if let Ok(meta) = fs::metadata(&target) {
        let _ = fs::set_permissions(&temp, meta.permissions());
    }
    // Another program reading the file at that moment can make a Windows rename fail briefly.
    let mut tries = 0;
    loop {
        match fs::rename(&temp, &target) {
            Ok(()) => return Ok(()),
            Err(_) if tries < 4 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => {
                let _ = fs::remove_file(&temp);
                return Err(SetupError::WriteFailed);
            }
        }
    }
}
