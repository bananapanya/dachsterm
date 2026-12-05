//! The last work (AW.12): the main window's tabs, their agents and the independent windows, kept
//! in one unnamed row that the app overwrites as they change and opens again at the next start.
//! The row shares the named workspaces' format (`named_workspaces.rs`) but not their table, so the
//! named list never shows it and an older app, which does not know the table, ignores it.
//!
//! `tries` counts the starts that began opening the row since it was last written. Opening marks a
//! try first, and the first write after a restore settles clears the count, so a restore that keeps
//! ending the app is seen at the next start instead of running again and again.
use super::{
    Result, Store, db_error,
    named_workspaces::{Data, read_stored, validate},
};
use crate::ui_text::MessageKey as Msg;
use rusqlite::OptionalExtension;
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LastWork {
    pub data: Data,
    /// Starts that began opening this row since it was written.
    pub tries: u32,
    pub updated: i64,
}

impl Store {
    /// The last work, or None when nothing was kept. A damaged row is an error, never empty work.
    pub fn last_work(&self) -> Result<Option<LastWork>> {
        let row = self
            .0
            .lock()
            .unwrap()
            .query_row(
                "SELECT data,tries,updated FROM last_work WHERE slot=0",
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, u32>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(db_error)?;
        let Some((text, tries, updated)) = row else {
            return Ok(None);
        };
        let data = read_stored(&text, Msg::NATIVE_LAST_WORK_NAME.text())?;
        Ok(Some(LastWork {
            data,
            tries,
            updated,
        }))
    }

    /// Notes that a start began opening the last work. Nothing kept is nothing to mark.
    pub fn mark_last_work_try(&self) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute("UPDATE last_work SET tries=tries+1 WHERE slot=0", [])
            .map_err(db_error)?;
        Ok(())
    }

    /// Replaces the last work, or forgets it when there is no tab to keep. Either clears the tries.
    pub fn save_last_work(&self, data: Option<&Data>) -> Result<()> {
        let db = self.0.lock().unwrap();
        match data {
            None => db.execute("DELETE FROM last_work", []),
            Some(data) => {
                validate(data)?;
                let text = serde_json::to_string(data)
                    .map_err(|_| Msg::NATIVE_NAMED_WORKSPACES_INVALID.text())?;
                db.execute(
                    "INSERT INTO last_work(slot,data,updated,tries) VALUES(0,?1,unixepoch(),0)
                     ON CONFLICT(slot) DO UPDATE SET data=excluded.data,updated=excluded.updated,tries=0",
                    [text],
                )
            }
        }
        .map_err(db_error)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::super::named_workspaces::parse;
    use super::*;
    use serde_json::json;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        (dir, store)
    }
    fn data(label: &str) -> Data {
        parse(json!({
            "v": 2,
            "root": { "type": "group", "active": 0, "tabs": [
                { "kind": "local", "targetId": "default-shell", "label": label, "folder": "/srv",
                  "agent": { "program": "claude" } }
            ]},
            "focused": 0, "tunnels": [], "folders": []
        }))
        .unwrap()
    }

    #[test]
    fn one_row_is_overwritten_and_never_listed_as_a_named_workspace() {
        let (_dir, store) = store();
        assert_eq!(store.last_work().unwrap(), None);
        store.save_last_work(Some(&data("a"))).unwrap();
        store.save_last_work(Some(&data("b"))).unwrap();
        let kept = store.last_work().unwrap().unwrap();
        assert_eq!(kept.data, data("b"));
        assert_eq!(kept.tries, 0);
        assert!(store.named_workspaces().unwrap().is_empty());
        let rows: i64 = store
            .0
            .lock()
            .unwrap()
            .query_row("SELECT count(*) FROM last_work", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1);
        store.save_last_work(None).unwrap();
        assert_eq!(store.last_work().unwrap(), None);
        // Marking nothing kept does nothing.
        store.mark_last_work_try().unwrap();
        assert_eq!(store.last_work().unwrap(), None);
    }

    #[test]
    fn tries_count_until_the_next_write() {
        let (_dir, store) = store();
        store.save_last_work(Some(&data("a"))).unwrap();
        store.mark_last_work_try().unwrap();
        store.mark_last_work_try().unwrap();
        assert_eq!(store.last_work().unwrap().unwrap().tries, 2);
        store.save_last_work(Some(&data("a"))).unwrap();
        assert_eq!(store.last_work().unwrap().unwrap().tries, 0);
    }

    #[test]
    fn a_damaged_or_invalid_row_is_an_error() {
        let (_dir, store) = store();
        store.save_last_work(Some(&data("a"))).unwrap();
        store
            .0
            .lock()
            .unwrap()
            .execute("UPDATE last_work SET data='{\"v\":2}'", [])
            .unwrap();
        assert!(store.last_work().unwrap_err().contains("손상"));
        let mut empty = data("a");
        empty.root = super::super::named_workspaces::Node::Group {
            tabs: vec![],
            active: 0,
        };
        assert!(store.save_last_work(Some(&empty)).is_err());
    }

    #[test]
    fn the_table_arrives_in_an_older_database_without_a_new_schema_version() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        drop(Store::open(&path).unwrap());
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch("DROP TABLE last_work").unwrap();
        let before: i64 = db
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        drop(db);
        let store = Store::open(&path).unwrap();
        store.save_last_work(Some(&data("a"))).unwrap();
        let after: i64 = store
            .0
            .lock()
            .unwrap()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(after, before);
    }
}
