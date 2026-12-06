use super::*;
use crate::api::{
    collection::{MAX_DEPTH, MAX_ENTRIES},
    files::{body_path, is_link},
};
use std::collections::HashSet;
use tempfile::TempPath;

const UNMANAGED: Msg = Msg::NATIVE_API_COLLECTION_UNMANAGED_FILES;

/// tempfile uses a no-replace rename on Windows and macOS. The source belongs to
/// the user, so an error must leave it in place instead of running temporary cleanup.
pub(in crate::api) fn rename_new(source: &Path, target: &Path) -> Result<()> {
    let mut source = TempPath::try_from_path(source).map_err(|_| FAILED)?;
    source.disable_cleanup(true);
    source.persist_noclobber(target).map_err(|e| {
        if e.error.kind() == io::ErrorKind::AlreadyExists {
            CONFLICT.into()
        } else {
            FAILED.into()
        }
    })
}

pub(super) fn create(path: &Path, name: &str, seq: i64) -> Result<()> {
    let temp = tempfile::tempdir_in(path.parent().ok_or(INVALID)?).map_err(|_| FAILED)?;
    update(temp.path(), ItemKind::Folder, Some(name), Some(seq))?;
    rename_new(temp.path(), path)
}

// Folder copies contain the folder metadata, requests, and the actual referenced
// bodies. A collection may be a Git checkout with unrelated, even private files.
// Deletion is stricter: leave the entire folder in place when it owns other content.
fn walk(source: &Path, copy_to: Option<&Path>, depth: usize, count: &mut usize) -> Result<()> {
    if depth > MAX_DEPTH {
        return Err(Msg::NATIVE_API_COLLECTION_TREE_LIMIT.into());
    }
    let mut managed = HashSet::new();
    let mut regular = Vec::new();
    for entry in fs::read_dir(source).map_err(|_| FAILED)? {
        let entry = entry.map_err(|_| FAILED)?;
        *count += 1;
        if *count > MAX_ENTRIES {
            return Err(Msg::NATIVE_API_COLLECTION_TREE_LIMIT.into());
        }
        let path = entry.path();
        let name = entry.file_name().into_string().map_err(|_| UNMANAGED)?;
        let m = fs::symlink_metadata(&path).map_err(|_| FAILED)?;
        if name.starts_with('.') {
            if copy_to.is_some() {
                continue;
            }
            return Err(UNMANAGED.into());
        }
        if is_link(&m)
            || !(m.is_file() || m.is_dir())
            || name.eq_ignore_ascii_case("collection.json")
        {
            return Err(INVALID.into());
        }
        if m.is_dir() {
            let sub = copy_to.map(|dst| dst.join(&name));
            if let Some(dst) = &sub {
                fs::create_dir(dst).map_err(|_| FAILED)?;
            }
            walk(&path, sub.as_deref(), depth + 1, count)?;
        } else {
            if name.ends_with(REQUEST_SUFFIX) {
                let data = read_json(&path)?;
                if let Some(body) = body_path(&path, &data)?
                    && (copy_to.is_some() || request::conventional_body(&body))
                {
                    managed.insert(fs::canonicalize(body).map_err(|_| FAILED)?);
                }
                managed.insert(fs::canonicalize(&path).map_err(|_| FAILED)?);
            } else if name == "folder.json" {
                read_json(&path)?;
                managed.insert(fs::canonicalize(&path).map_err(|_| FAILED)?);
            }
            regular.push(path);
        }
    }
    for path in regular {
        let owned = managed.contains(&fs::canonicalize(&path).map_err(|_| FAILED)?);
        match copy_to {
            Some(dst) if owned => {
                fs::copy(&path, dst.join(path.file_name().ok_or(INVALID)?)).map_err(|_| FAILED)?;
            }
            None if !owned => return Err(UNMANAGED.into()),
            _ => (),
        }
    }
    Ok(())
}

pub(super) fn transfer(
    source: &Path,
    target: &Path,
    name: Option<&str>,
    seq: Option<i64>,
    copy: bool,
) -> Result<()> {
    if copy {
        let stage = tempfile::tempdir_in(target.parent().ok_or(INVALID)?).map_err(|_| FAILED)?;
        walk(source, Some(stage.path()), 0, &mut 0)?;
        update(stage.path(), ItemKind::Folder, name, seq)?;
        rename_new(stage.path(), target)
    } else {
        guard_managed(source)?;
        rename_new(source, target)?;
        if let Err(error) = update(target, ItemKind::Folder, name, seq) {
            rename_new(target, source)?;
            return Err(error);
        }
        Ok(())
    }
}

pub(super) fn guard_managed(source: &Path) -> Result<()> {
    walk(source, None, 0, &mut 0)
}

pub(super) fn delete(path: &Path) -> Result<()> {
    let trash = tempfile::tempdir_in(path.parent().ok_or(INVALID)?).map_err(|_| FAILED)?;
    let moved = trash.path().join("folder");
    rename_new(path, &moved)?;
    if let Err(error) = guard_managed(&moved) {
        if rename_new(&moved, path).is_err() {
            let _ = trash.keep(); // A concurrent file took the old name. Keep the entire tree.
        }
        return Err(error);
    }
    trash.close().map_err(|_| FAILED.into())
}
