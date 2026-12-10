//! The tops a local file panel can jump to: this PC's drives on Windows, `/` and the mounted
//! volumes on macOS, and inside WSL `/` with the Windows drives as WSL mounts them under `/mnt`.

use crate::{AppState, local_files::blocking, storage::Result};
use tauri::State;

/// The drive letters Windows has now, such as `C`, in order.
#[cfg(windows)]
fn drive_letters() -> Vec<char> {
    // SAFETY: takes no arguments and only returns a bit mask.
    let mask = unsafe { windows_sys::Win32::Storage::FileSystem::GetLogicalDrives() };
    letters_of(mask)
}

#[cfg(not(windows))]
fn drive_letters() -> Vec<char> {
    Vec::new()
}

/// Bit 0 is `A`, bit 25 is `Z`.
#[cfg_attr(not(windows), allow(dead_code))]
fn letters_of(mask: u32) -> Vec<char> {
    (b'A'..=b'Z')
        .enumerate()
        .filter(|(bit, _)| mask & (1 << bit) != 0)
        .map(|(_, letter)| letter as char)
        .collect()
}

/// `/` and every folder of `/Volumes` but the one that leads back to `/`, the startup disk.
#[cfg(target_os = "macos")]
fn volumes() -> Vec<String> {
    let mut roots = vec!["/".to_string()];
    let Ok(entries) = std::fs::read_dir("/Volumes") else {
        return roots;
    };
    let mut found: Vec<String> = entries
        .flatten()
        .filter(|entry| {
            std::fs::canonicalize(entry.path()).is_ok_and(|real| real != std::path::Path::new("/"))
        })
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.path().to_string_lossy().into_owned())
        .collect();
    found.sort();
    roots.extend(found);
    roots
}

fn roots(wsl: bool) -> Vec<String> {
    let letters = drive_letters();
    if wsl {
        let mounts = letters
            .iter()
            .map(|letter| format!("/mnt/{}", letter.to_ascii_lowercase()));
        return std::iter::once("/".to_string()).chain(mounts).collect();
    }
    native_roots(&letters)
}

#[cfg(target_os = "macos")]
fn native_roots(_: &[char]) -> Vec<String> {
    volumes()
}

#[cfg(not(target_os = "macos"))]
fn native_roots(letters: &[char]) -> Vec<String> {
    if letters.is_empty() {
        return vec!["/".to_string()];
    }
    letters
        .iter()
        .map(|letter| format!(r"{letter}:\"))
        .collect()
}

/// A WSL distribution mounts the Windows drives itself; one with automount off simply shows
/// `/mnt/c` as missing when it is opened.
#[tauri::command]
pub async fn local_files_roots(
    state: State<'_, AppState>,
    target_id: String,
) -> Result<Vec<String>> {
    let wsl = state.locals.target(&target_id)?.id.starts_with("wsl:");
    blocking(move || Ok(roots(wsl))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letters_follow_the_mask_bits() {
        assert_eq!(letters_of(0b1100), vec!['C', 'D']);
        assert_eq!(letters_of(1 | 1 << 25), vec!['A', 'Z']);
        assert!(letters_of(0).is_empty());
    }

    #[test]
    fn wsl_roots_start_at_the_linux_root() {
        assert_eq!(roots(true).first().map(String::as_str), Some("/"));
        assert!(
            roots(true)
                .iter()
                .skip(1)
                .all(|root| root.starts_with("/mnt/"))
        );
    }

    #[test]
    fn this_pc_has_at_least_one_root() {
        assert!(!roots(false).is_empty());
    }
}
