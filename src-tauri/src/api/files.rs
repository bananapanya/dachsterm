//! Portable collection paths and the bounded, atomic metadata file format.
use crate::{failure::disk, storage::Result, ui_text::MessageKey as Msg};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};

pub(super) use crate::local_links::linked as is_link;
pub(super) const INVALID_TARGET: Msg = Msg::NATIVE_API_COLLECTION_INVALID_TARGET;
pub(super) const INVALID_METADATA: Msg = Msg::NATIVE_API_COLLECTION_INVALID_METADATA;
const MAX_METADATA: usize = 2 * 1024 * 1024;

pub(super) fn validate_name(name: &str) -> Result<()> {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let device_number = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"));
    if name.is_empty()
        || name.starts_with('.')
        || name.ends_with([' ', '.'])
        || name.len() > 255
        || name
            .chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
        || matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        || device_number.is_some_and(|n| {
            matches!(
                n,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    {
        Err(Msg::NATIVE_API_COLLECTION_INVALID_NAME.into())
    } else {
        Ok(())
    }
}

pub(super) fn reserved_root_name(name: &str) -> bool {
    ["environments", "mocks", "loads", "layouts", "data"]
        .iter()
        .any(|reserved| name.eq_ignore_ascii_case(reserved))
}

pub(super) fn nested_collection(dir: &Path) -> Result<bool> {
    match fs::symlink_metadata(dir.join("collection.json")) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(disk(e)),
    }
}

pub(super) fn canonical_root(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() {
        return Err(INVALID_TARGET.into());
    }
    let metadata = fs::symlink_metadata(path).map_err(disk)?;
    if !metadata.is_dir() || is_link(&metadata) {
        return Err(INVALID_TARGET.into());
    }
    path.canonicalize().map_err(disk)
}

/// IPC paths are slash-separated, relative to the canonical directory selected by the user.
pub(super) fn resolve(root: &Path, relative: &str) -> Result<PathBuf> {
    resolve_relative(root, relative, false)
}

/// A request attachment may also come from the collection's data directory.
pub(super) fn resolve_attachment(root: &Path, relative: &str) -> Result<PathBuf> {
    let path = resolve_relative(root, relative, true)?;
    regular(&path)?;
    Ok(path)
}

fn resolve_relative(root: &Path, relative: &str, allow_data: bool) -> Result<PathBuf> {
    let mut path = canonical_root(root)?;
    if path != root {
        return Err(INVALID_TARGET.into());
    }
    if relative.is_empty() {
        return Ok(path);
    }
    for (index, part) in relative.split('/').enumerate() {
        validate_name(part)?;
        if index == 0
            && reserved_root_name(part)
            && !(allow_data && part.eq_ignore_ascii_case("data"))
        {
            return Err(INVALID_TARGET.into());
        }
        path.push(part);
        let metadata = fs::symlink_metadata(&path).map_err(disk)?;
        if is_link(&metadata)
            || !(metadata.is_dir() || metadata.is_file())
            || metadata.is_dir() && nested_collection(&path)?
        {
            return Err(INVALID_TARGET.into());
        }
    }
    Ok(path)
}

fn regular(path: &Path) -> Result<()> {
    let metadata = fs::symlink_metadata(path).map_err(disk)?;
    if metadata.is_file() && !is_link(&metadata) {
        Ok(())
    } else {
        Err(INVALID_TARGET.into())
    }
}

pub(super) fn metadata_prefix(path: &Path) -> Result<Vec<u8>> {
    regular(path)?;
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(disk)?
        .take((MAX_METADATA + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(disk)?;
    Ok(bytes)
}

pub(super) fn preview(path: &Path) -> Result<String> {
    let bytes = metadata_prefix(path)?;
    if bytes.len() <= MAX_METADATA {
        return Ok(String::from_utf8_lossy(&bytes).into_owned());
    }
    Ok(format!(
        "{}\n\n{}",
        String::from_utf8_lossy(&bytes[..MAX_METADATA]),
        Msg::NATIVE_API_COLLECTION_PREVIEW_LIMIT
    ))
}

pub(super) fn read_json(path: &Path) -> Result<Value> {
    let bytes = metadata_prefix(path)?;
    decode_json(&bytes)
}

pub(super) fn decode_json(bytes: &[u8]) -> Result<Value> {
    if bytes.len() > MAX_METADATA {
        return Err(Msg::NATIVE_API_COLLECTION_LARGE_METADATA.into());
    }
    // Windows editors can prefix their UTF-8 JSON with a byte-order mark.
    let json = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let value: Value = serde_json::from_slice(json).map_err(|_| INVALID_METADATA.to_string())?;
    match value.get("format").and_then(Value::as_u64) {
        Some(1) => Ok(value),
        Some(_) => Err(Msg::NATIVE_API_COLLECTION_VERSION.into()),
        None => Err(INVALID_METADATA.into()),
    }
}

/// Fill omitted v1 defaults without removing extension fields in documents or array items.
pub(super) fn fill_defaults(document: &mut Value, defaults: Value) {
    match (document, defaults) {
        (Value::Object(fields), Value::Object(expected)) => {
            for (k, v) in expected {
                if let Some(existing) = fields.get_mut(&k) {
                    fill_defaults(existing, v);
                } else {
                    fields.insert(k, v);
                }
            }
        }
        (Value::Array(items), Value::Array(expected)) => {
            for (item, v) in items.iter_mut().zip(expected) {
                fill_defaults(item, v);
            }
        }
        _ => (),
    }
}

pub(super) fn write_json(path: &Path, value: &Value, replace: bool) -> Result<()> {
    let mut bytes = serde_json::to_vec_pretty(value).map_err(|_| INVALID_METADATA)?;
    bytes.push(b'\n');
    if bytes.len() > MAX_METADATA {
        return Err(Msg::NATIVE_API_COLLECTION_LARGE_METADATA.into());
    }
    if replace {
        match fs::symlink_metadata(path) {
            Ok(m) if !m.is_file() || is_link(&m) => return Err(INVALID_TARGET.into()),
            Err(e) if e.kind() != ErrorKind::NotFound => return Err(disk(e)),
            _ => {}
        }
        return crate::maintenance::atomic_write(path, &bytes);
    }
    let mut pending =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(INVALID_TARGET)?).map_err(disk)?;
    pending.write_all(&bytes).map_err(disk)?;
    pending.as_file().sync_all().map_err(disk)?;
    pending.persist_noclobber(path).map_err(|e| {
        if e.error.kind() == ErrorKind::AlreadyExists {
            Msg::NATIVE_API_COLLECTION_FILE_CONFLICT.into()
        } else {
            disk(e.error)
        }
    })?;
    Ok(())
}

pub(super) fn body_path(request: &Path, value: &Value) -> Result<Option<PathBuf>> {
    let Some(reference) = value.get("body").and_then(|b| b.get("file")) else {
        return Ok(None);
    };
    let name = reference.as_str().ok_or(INVALID_METADATA)?;
    validate_name(name)?;
    let lower = name.to_ascii_lowercase();
    if matches!(lower.as_str(), "collection.json" | "folder.json") || lower.ends_with(".req.json") {
        return Err(INVALID_TARGET.into());
    }
    let path = request.parent().ok_or(INVALID_TARGET)?.join(name);
    regular(&path)?;
    Ok(Some(path))
}
