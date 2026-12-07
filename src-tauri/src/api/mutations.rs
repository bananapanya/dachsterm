//! Disk operations for the API sidebar. Registered roots are resolved by the command layer.
mod directory;
mod order;
mod request;
pub(super) use directory::rename_new;
pub(super) use request::reclaimable;
#[cfg(test)]
mod tests;

use super::{
    collection::children,
    files::{read_json, reserved_root_name, resolve, validate_name, write_json},
    model::{ItemKind, TreeItem},
};
use crate::{storage::Result, ui_text::MessageKey as Msg};
use icu_normalizer::ComposingNormalizerBorrowed;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

const INVALID: Msg = Msg::NATIVE_API_COLLECTION_INVALID_TARGET;
const CONFLICT: Msg = Msg::NATIVE_API_COLLECTION_FILE_CONFLICT;
const FAILED: Msg = Msg::NATIVE_API_COLLECTION_CHANGE_FAILED;
const REQUEST_SUFFIX: &str = ".req.json";

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum TreeAction {
    CreateTcp {
        parent: String,
        name: String,
    },
    Create {
        parent: String,
        item_kind: ItemKind,
        name: String,
    },
    Rename {
        path: String,
        name: String,
    },
    Duplicate {
        path: String,
        name: String,
    },
    Delete {
        path: String,
    },
    Move {
        path: String,
        parent: String,
        before: Option<String>,
    },
}

fn split_item(path: &str) -> (&str, &str) {
    path.rsplit_once('/').unwrap_or(("", path))
}

impl TreeAction {
    pub(super) fn allocate_name(&mut self, root: &Path) -> Result<String> {
        let (parent, name, suffix) = match self {
            Self::Create {
                parent,
                name,
                item_kind: ItemKind::Folder,
            } => (parent, name, ""),
            Self::Create {
                parent,
                name,
                item_kind: ItemKind::Request,
            }
            | Self::CreateTcp { parent, name } => (parent, name, REQUEST_SUFFIX),
            _ => return Err(INVALID.into()),
        };
        *name = super::names::available(&resolve(root, parent)?, name, suffix)?;
        Ok(name.clone())
    }
}

fn item(root: &Path, relative: &str) -> Result<(PathBuf, TreeItem)> {
    let path = resolve(root, relative)?;
    let found = children(root, split_item(relative).0)?
        .into_iter()
        .find(|child| child.path == relative && child.error.is_none())
        .ok_or(INVALID)?;
    Ok((path, found))
}

fn destination(root: &Path, parent: &str, leaf: &str) -> Result<PathBuf> {
    validate_name(leaf)?;
    if leaf.eq_ignore_ascii_case("folder.json")
        || leaf.eq_ignore_ascii_case("collection.json")
        || (parent.is_empty() && reserved_root_name(leaf))
    {
        return Err(INVALID.into());
    }
    let dir = resolve(root, parent)?;
    if !dir.is_dir() {
        return Err(INVALID.into());
    }
    Ok(dir.join(leaf))
}

fn named_leaf(name: &str, kind: ItemKind) -> Result<String> {
    validate_name(name)?;
    Ok(match kind {
        ItemKind::Folder => name.to_owned(),
        ItemKind::Request => format!("{name}{REQUEST_SUFFIX}"),
    })
}

fn require_absent(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(FAILED.into()),
        Ok(_) => Err(CONFLICT.into()),
    }
}

fn metadata_path(path: &Path, kind: ItemKind) -> PathBuf {
    match kind {
        ItemKind::Folder => path.join("folder.json"),
        ItemKind::Request => path.to_owned(),
    }
}

fn metadata(path: &Path, kind: ItemKind) -> Result<(Value, bool)> {
    let path = metadata_path(path, kind);
    match fs::symlink_metadata(&path) {
        Err(e) if kind == ItemKind::Folder && e.kind() == io::ErrorKind::NotFound => {
            Ok((json!({"format": 1}), false))
        }
        _ => Ok((read_json(&path)?, true)),
    }
}

fn update(path: &Path, kind: ItemKind, name: Option<&str>, seq: Option<i64>) -> Result<()> {
    let (mut data, exists) = metadata(path, kind)?;
    if let Some(name) = name {
        data["name"] = name.into();
    }
    if let Some(seq) = seq {
        data["seq"] = seq.into();
    }
    write_json(&metadata_path(path, kind), &data, exists)
}

fn create(root: &Path, parent: &str, kind: ItemKind, name: &str) -> Result<()> {
    let path = destination(root, parent, &named_leaf(name, kind)?)?;
    require_absent(&path)?;
    let seq = order::insertion(root, parent, None, None)?;
    match kind {
        ItemKind::Folder => directory::create(&path, name, seq),
        ItemKind::Request => write_json(
            &path,
            &json!({
                "format": 1, "seq": seq, "name": name, "method": "GET", "url": ""
            }),
            false,
        ),
    }
}

fn duplicate_or_rename(root: &Path, relative: &str, name: &str, duplicate: bool) -> Result<()> {
    let (source, item) = item(root, relative)?;
    let (parent, _) = split_item(relative);
    let target = destination(root, parent, &named_leaf(name, item.kind)?)?;
    if !duplicate && target == source {
        return update(&source, item.kind, Some(name), None);
    }
    if !duplicate && fs::symlink_metadata(&target).is_ok() {
        // On case-insensitive and normalization-insensitive volumes the new spelling
        // can already point to this entry. A private staging name disambiguates it.
        let folded = |path: &Path| {
            let leaf = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            ComposingNormalizerBorrowed::new_nfc()
                .normalize(leaf)
                .to_lowercase()
        };
        if folded(&source) == folded(&target) {
            return rename_spelling(&source, &target, item.kind, name);
        }
    }
    require_absent(&target)?;
    let seq = if duplicate {
        Some(order::insertion(root, parent, None, None)?)
    } else {
        None
    };
    transfer(&source, &target, item.kind, Some(name), seq, duplicate)
}

fn rename_spelling(source: &Path, target: &Path, kind: ItemKind, name: &str) -> Result<()> {
    if kind == ItemKind::Folder {
        directory::guard_managed(source)?;
    }
    let temp = tempfile::tempdir_in(source.parent().ok_or(INVALID)?).map_err(|_| FAILED)?;
    let held = temp.path().join("item");
    directory::rename_new(source, &held)?;
    if let Err(error) = directory::rename_new(&held, target) {
        if directory::rename_new(&held, source).is_err() {
            let _ = temp.keep();
        }
        return Err(error);
    }
    if let Err(error) = update(target, kind, Some(name), None) {
        // Move through the same private name to restore the original spelling.
        directory::rename_new(target, &held)?;
        if directory::rename_new(&held, source).is_err() {
            let _ = temp.keep();
        }
        return Err(error);
    }
    Ok(())
}

fn transfer(
    source: &Path,
    target: &Path,
    kind: ItemKind,
    name: Option<&str>,
    seq: Option<i64>,
    copy: bool,
) -> Result<()> {
    match kind {
        ItemKind::Folder => directory::transfer(source, target, name, seq, copy),
        ItemKind::Request => request::transfer(source, target, name, seq, copy),
    }
}

fn move_item(
    root: &Path,
    other: &Path,
    relative: &str,
    parent: &str,
    before: Option<&str>,
) -> Result<()> {
    let (source, item) = item(root, relative)?;
    let target = destination(other, parent, split_item(relative).1)?;
    let in_place = target == source;
    if !in_place {
        require_absent(&target)?;
        if target.starts_with(&source) {
            return Err(INVALID.into());
        }
    } else if before == Some(relative) {
        return Ok(());
    }
    let seq = order::insertion(other, parent, in_place.then_some(relative), before)?;
    if in_place {
        return update(&source, item.kind, None, Some(seq));
    }
    transfer(&source, &target, item.kind, None, Some(seq), root != other)
}

pub fn apply(root: &Path, destination_root: &Path, action: TreeAction) -> Result<()> {
    match action {
        TreeAction::CreateTcp { parent, name } => {
            let path = destination(root, &parent, &named_leaf(&name, ItemKind::Request)?)?;
            let seq = order::insertion(root, &parent, None, None)?;
            write_json(
                &path,
                &json!({"format":1,"seq":seq,"name":name,"method":"TCP","url":"","tcp":{}}),
                false,
            )
        }
        TreeAction::Create {
            parent,
            item_kind,
            name,
        } => create(root, &parent, item_kind, &name),
        TreeAction::Rename { path, name } if path.is_empty() => {
            super::collection::rename(root, &name)
        }
        TreeAction::Rename { path, name } => duplicate_or_rename(root, &path, &name, false),
        TreeAction::Duplicate { path, name } => duplicate_or_rename(root, &path, &name, true),
        TreeAction::Delete { path } => {
            let (source, item) = item(root, &path)?;
            match item.kind {
                ItemKind::Folder => directory::delete(&source),
                ItemKind::Request => request::delete(&source),
            }
        }
        TreeAction::Move {
            path,
            parent,
            before,
        } => move_item(root, destination_root, &path, &parent, before.as_deref()),
    }
}
