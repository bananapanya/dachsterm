//! Edits kept from an earlier run, read back from `edits/<id>/recovery.json`.
use super::{Edit, Editors, ask_mode, original_encoding};
use crate::ui_text::MessageKey as Msg;
use std::path::{Path, PathBuf};

const RECORD: &str = "recovery.json";
/// The working file is there, but what it belongs to cannot be read. The app only shows where it
/// is: without the record it does not know the server, the path or what was already uploaded.
pub(super) const UNREADABLE: &str = "unreadable";

fn read(folder: &Path) -> Option<Edit> {
    let data = crate::maintenance::read_config(&folder.join(RECORD)).ok()?;
    if data.len() >= 65536 {
        return None;
    }
    let edit: Edit = serde_json::from_slice(&data).ok()?;
    (edit.local.parent() == Some(folder) && edit.local.is_file()).then_some(edit)
}

/// The file the user worked on, or any other one kept in the folder, such as a `.bak`.
fn kept_file(folder: &Path) -> Option<PathBuf> {
    let mut files: Vec<_> = std::fs::read_dir(folder)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && !path.ends_with(RECORD))
        .collect();
    files.sort_by_key(|path| (path.file_stem() != Some("working".as_ref()), path.clone()));
    files.into_iter().next()
}

fn unreadable(folder: &Path) -> Option<Edit> {
    let id = folder.file_name()?.to_str()?;
    // Other folders are not the app's. One with no file left has nothing to lose.
    uuid::Uuid::parse_str(id).ok()?;
    let local = kept_file(folder)?;
    Some(Edit {
        id: id.into(),
        connection_id: String::new(),
        profile_id: String::new(),
        destination: String::new(),
        encoding: original_encoding(),
        upload_mode: ask_mode(),
        remote: local.file_name()?.to_string_lossy().into_owned(),
        local,
        baseline: String::new(),
        uploaded: String::new(),
        status: UNREADABLE.into(),
        message: Msg::NATIVE_EDITOR_RECOVERY_RECORD_UNREADABLE.into(),
        mode_after_connection: None,
    })
}

impl Editors {
    pub fn recover(&self, root: &Path) {
        let Ok(folders) = std::fs::read_dir(root) else {
            return;
        };
        for folder in folders.flatten().map(|entry| entry.path()) {
            let found = read(&folder).map(|mut edit| {
                edit.status = "recovery".into();
                edit.message = Msg::NATIVE_EDITOR_A_SAVED_VERSION_IS_AVAILABLE.into();
                edit
            });
            if let Some(edit) = found.or_else(|| unreadable(&folder)) {
                self.entries.lock().unwrap().insert(edit.id.clone(), edit);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(root: &Path, files: &[(&str, &str)]) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        std::fs::create_dir(root.join(&id)).unwrap();
        for (name, text) in files {
            std::fs::write(root.join(&id).join(name), text).unwrap();
        }
        id
    }

    #[tokio::test]
    async fn an_edit_whose_record_is_damaged_is_shown_and_left_alone() {
        let root = tempfile::tempdir().unwrap();
        let damaged = folder(
            root.path(),
            &[
                ("a.bak", "old"),
                ("working.txt", "mine"),
                (RECORD, "{\"id\":"),
            ],
        );
        let missing = folder(root.path(), &[("working.txt", "mine")]);
        // What an interrupted clean-up leaves, and folders the app did not make.
        folder(root.path(), &[(RECORD, "{}")]);
        folder(root.path(), &[]);
        std::fs::create_dir(root.path().join("mine")).unwrap();
        std::fs::write(root.path().join("mine/working.txt"), "mine").unwrap();

        let editors = Editors::default();
        editors.recover(root.path());
        let list = editors.list();
        assert_eq!(list.len(), 2);
        for edit in &list {
            assert!(edit.id == damaged || edit.id == missing);
            assert_eq!(edit.status, UNREADABLE);
            assert_eq!(edit.local, root.path().join(&edit.id).join("working.txt"));
        }
        // Nothing may write a new record over the damaged one, or remove the folder.
        assert!(editors.pause(&damaged).is_err());
        assert!(editors.set_mode(&damaged, "auto").await.is_err());
        assert!(editors.close(&damaged, root.path()).await.is_err());
        let record = std::fs::read_to_string(root.path().join(&damaged).join(RECORD)).unwrap();
        assert_eq!(record, "{\"id\":");
    }

    #[test]
    fn a_whole_record_comes_back_as_before() {
        let root = tempfile::tempdir().unwrap();
        let id = folder(root.path(), &[("working.txt", "mine")]);
        let mut edit = unreadable(&root.path().join(&id)).unwrap();
        edit.status = "watching".into();
        super::super::persist(&edit).unwrap();
        let editors = Editors::default();
        editors.recover(root.path());
        assert_eq!(editors.list()[0].status, "recovery");
    }
}
