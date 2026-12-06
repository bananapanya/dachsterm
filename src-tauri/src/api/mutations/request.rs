use super::*;
use crate::api::files::body_path;
use std::time::SystemTime;
use tempfile::{NamedTempFile, TempPath};

// A body may be used by multiple requests, or refer to a user-maintained data file.
// Only reclaim a conventional sidecar when every other request rules out a reference.
pub(super) fn conventional_body(body: &Path) -> bool {
    body.file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|n| n.contains(".body."))
}

pub(in crate::api) fn reclaimable(request: &Path, body: &Path) -> bool {
    if !conventional_body(body) {
        return false;
    }
    let Some(dir) = request.parent() else {
        return false;
    };
    let (Ok(entries), Ok(body)) = (fs::read_dir(dir), fs::canonicalize(body)) else {
        return false;
    };
    for entry in entries {
        let Ok(entry) = entry else { return false };
        let path = entry.path();
        if path == request
            || !entry
                .file_name()
                .to_string_lossy()
                .to_ascii_lowercase()
                .ends_with(REQUEST_SUFFIX)
        {
            continue;
        }
        match read_json(&path).and_then(|v| body_path(&path, &v)) {
            Ok(None) => (),
            Ok(Some(other)) if fs::canonicalize(&other).is_ok_and(|p| p != body) => (),
            _ => return false,
        }
    }
    true
}

fn stamp(meta: fs::Metadata) -> Result<(u64, SystemTime)> {
    Ok((meta.len(), meta.modified().map_err(|_| FAILED)?))
}

struct CopiedBody {
    path: TempPath,
    revision: (u64, SystemTime),
}

fn copy_body(source: &Path, target_request: &Path) -> Result<(String, CopiedBody)> {
    let dir = target_request.parent().ok_or(INVALID)?;
    let stem = target_request
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(|s| s.strip_suffix(REQUEST_SUFFIX))
        .ok_or(INVALID)?;
    let extension = source.extension().and_then(|s| s.to_str()).unwrap_or("txt");
    let mut name = format!("{stem}.body.{extension}");
    if fs::symlink_metadata(dir.join(&name)).is_ok() {
        name = format!("{stem}-{}.body.{extension}", uuid::Uuid::new_v4());
    }
    validate_name(&name)?;
    let target = dir.join(&name);
    let mut temp = NamedTempFile::new_in(dir).map_err(|_| FAILED)?;
    let mut input = fs::File::open(source).map_err(|_| FAILED)?;
    let original = stamp(input.metadata().map_err(|_| FAILED)?)?;
    io::copy(&mut input, &mut temp).map_err(|_| FAILED)?;
    if stamp(input.metadata().map_err(|_| FAILED)?)? != original {
        return Err(CONFLICT.into());
    }
    temp.as_file().sync_all().map_err(|_| FAILED)?;
    temp.persist_noclobber(&target).map_err(|e| {
        if e.error.kind() == io::ErrorKind::AlreadyExists {
            CONFLICT
        } else {
            FAILED
        }
    })?;
    let guard = TempPath::try_from_path(target).map_err(|_| FAILED)?;
    Ok((
        name,
        CopiedBody {
            path: guard,
            revision: original,
        },
    ))
}

pub(super) fn transfer(
    source: &Path,
    target: &Path,
    name: Option<&str>,
    seq: Option<i64>,
    copy: bool,
) -> Result<()> {
    let original = read_json(source)?;
    let body = body_path(source, &original)?;
    let mut data = original.clone();
    if let Some(name) = name {
        data["name"] = name.into();
    }
    if let Some(seq) = seq {
        data["seq"] = seq.into();
    }

    let keep_reference = !copy && source.parent() == target.parent();
    let mut staged_body = None;
    if let Some(body) = body.as_deref().filter(|_| !keep_reference) {
        let (filename, copy) = copy_body(body, target)?;
        data["body"]["file"] = filename.into();
        staged_body = Some(copy);
    }
    write_json(target, &data, false)?;
    let mut staged_request = TempPath::try_from_path(target).map_err(|_| FAILED)?;
    if !copy {
        if read_json(source)? != original {
            return Err(CONFLICT.into());
        }
        if let (Some(body), Some(copy)) = (&body, &staged_body)
            && stamp(fs::symlink_metadata(body).map_err(|_| FAILED)?)? != copy.revision
        {
            return Err(CONFLICT.into());
        }
        remove(source, body.filter(|_| !keep_reference).as_deref())?;
    }
    staged_request.disable_cleanup(true);
    if let Some(body) = &mut staged_body {
        body.path.disable_cleanup(true);
    }
    Ok(())
}

fn remove(path: &Path, body: Option<&Path>) -> Result<()> {
    // Move both names into a private directory before unlinking. If the second move
    // fails (e.g. a Windows editor holds the body), put the original request back.
    let Some(body) = body.filter(|b| reclaimable(path, b)) else {
        return fs::remove_file(path).map_err(|_| FAILED.into());
    };
    let trash = tempfile::tempdir_in(path.parent().ok_or(INVALID)?).map_err(|_| FAILED)?;
    let saved = trash.path().join("request");
    fs::rename(path, &saved).map_err(|_| FAILED)?;
    if fs::rename(body, trash.path().join("body")).is_err() {
        if super::directory::rename_new(&saved, path).is_err() {
            // An external writer took the name. Preserve the original bytes for recovery.
            let _ = trash.keep();
        }
        return Err(FAILED.into());
    }
    Ok(())
}

pub(super) fn delete(path: &Path) -> Result<()> {
    let data = read_json(path)?;
    remove(path, body_path(path, &data)?.as_deref())
}
