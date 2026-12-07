//! Called under the collection semaphore. Compare existing entries using portable spelling.
use super::files;
use crate::{failure::disk, storage::Result};
use std::{collections::HashSet, fs, path::Path};

pub(super) fn available(dir: &Path, name: &str, suffix: &str) -> Result<String> {
    available_with_names(dir, name, suffix, [])
}

pub(super) fn for_create(dir: &Path, name: &str, suffix: &str, unique: bool) -> Result<String> {
    let available = available(dir, name, suffix)?;
    if !unique && available != name {
        return Err(crate::ui_text::MessageKey::NATIVE_API_COLLECTION_FILE_CONFLICT.into());
    }
    Ok(available)
}

pub(super) fn available_with_names(
    dir: &Path,
    name: &str,
    suffix: &str,
    aliases: impl IntoIterator<Item = String>,
) -> Result<String> {
    files::validate_name(name)?;
    let normalizer = icu_normalizer::ComposingNormalizerBorrowed::new_nfc();
    let folded = |value: &str| normalizer.normalize(value).to_lowercase();
    let mut occupied: HashSet<_> = aliases.into_iter().map(|alias| folded(&alias)).collect();
    for entry in fs::read_dir(dir).map_err(disk)? {
        occupied.insert(folded(&entry.map_err(disk)?.file_name().to_string_lossy()));
    }
    let mut candidate = name.to_owned();
    for index in 2.. {
        let filename = format!("{candidate}{suffix}");
        files::validate_name(&filename)?;
        if !occupied.contains(&folded(&filename)) {
            break;
        }
        candidate = format!("{name} ({index})");
    }
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renamed_collection_labels_and_reserved_entries_share_the_default_namespace() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("NEW")).unwrap();
        let name = available_with_names(root.path(), "New", "", [String::from("new (2)")]).unwrap();
        assert_eq!(name, "New (3)");
    }

    #[test]
    fn explicit_catalog_names_refuse_collisions_while_automatic_names_advance() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("ECHO.mock.json");
        fs::write(&old, b"existing").unwrap();
        assert!(for_create(root.path(), "Echo", ".mock.json", false).is_err());
        assert_eq!(
            for_create(root.path(), "Echo", ".mock.json", true).unwrap(),
            "Echo (2)"
        );
        assert_eq!(
            for_create(root.path(), "Echo", ".load.json", false).unwrap(),
            "Echo"
        );
        assert_eq!(fs::read(old).unwrap(), b"existing");
    }
}
