//! Gives a finished download its final name without replacing a file that is already there.
use std::{
    fs,
    io::{self, ErrorKind},
    path::Path,
};

/// Moves `from` to `to`, next to it. Fails with `AlreadyExists` when `to` is there, and `from`
/// stays. Runs to its end once started, even if the caller stops waiting.
pub(crate) async fn without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    let (from, to) = (from.to_owned(), to.to_owned());
    tokio::task::spawn_blocking(move || place(&from, &to))
        .await
        .map_err(io::Error::other)?
}

fn place(from: &Path, to: &Path) -> io::Result<()> {
    match fs::hard_link(from, to) {
        Ok(()) => fs::remove_file(from),
        Err(e) if matches!(e.kind(), ErrorKind::AlreadyExists | ErrorKind::NotFound) => Err(e),
        Err(_) => reserve_and_rename(from, to),
    }
}

/// For drives without hard links: exFAT and FAT32 USB drives, some network shares. macOS refuses
/// `renamex_np(RENAME_EXCL)` there too, so the name is taken with an empty file, which only
/// succeeds when nothing has it, and the download then replaces that file in one step. Stopped in
/// between, the empty file stays beside the whole download.
fn reserve_and_rename(from: &Path, to: &Path) -> io::Result<()> {
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(to)?;
    fs::rename(from, to).inspect_err(|_| {
        // Only the empty file made above; anything another program wrote there stays.
        if fs::metadata(to).is_ok_and(|m| m.len() == 0) {
            let _ = fs::remove_file(to);
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn moves_and_never_replaces(folder: &Path, place: fn(&Path, &Path) -> io::Result<()>) {
        let (part, target) = (folder.join(".dachsterm-1.part"), folder.join("한글.txt"));
        fs::write(&part, "first").unwrap();
        place(&part, &target).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"first");
        assert!(!part.exists());

        fs::write(&part, "second").unwrap();
        let error = place(&part, &target).unwrap_err();
        assert_eq!(error.kind(), ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&target).unwrap(), b"first");
        assert_eq!(fs::read(&part).unwrap(), b"second");
    }

    #[test]
    fn a_download_takes_a_free_name_and_never_replaces_a_file() {
        for place in [place, reserve_and_rename] {
            moves_and_never_replaces(tempfile::tempdir().unwrap().path(), place);
        }
    }

    #[test]
    fn a_failed_rename_leaves_no_empty_file() {
        let folder = tempfile::tempdir().unwrap();
        let target = folder.path().join("target");
        assert!(reserve_and_rename(&folder.path().join("missing"), &target).is_err());
        assert!(!target.exists());
    }

    // `DACHSTERM_TEST_NO_LINKS_DIR` names a folder on an exFAT or FAT32 drive.
    #[test]
    #[ignore = "needs a drive without hard links"]
    fn a_drive_without_hard_links_takes_a_download() {
        let root = std::env::var_os("DACHSTERM_TEST_NO_LINKS_DIR").expect("folder on the drive");
        let folder = tempfile::tempdir_in(root).unwrap();
        let (a, b) = (folder.path().join("a"), folder.path().join("b"));
        fs::write(&a, "").unwrap();
        assert!(fs::hard_link(&a, &b).is_err(), "this drive has hard links");
        moves_and_never_replaces(folder.path(), place);
    }
}
