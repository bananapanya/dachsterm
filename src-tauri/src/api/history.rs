pub use crate::storage::ApiHistoryEntry as Entry;
use crate::{
    failure::disk,
    storage::{HISTORY_LIMIT, Result, Store},
    ui_text::MessageKey as Msg,
};
use std::{
    fs,
    io::ErrorKind,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

impl Entry {
    pub(super) fn new(
        path: String,
        origin: Option<String>,
        method: String,
        url: &str,
        status: u16,
        elapsed_ms: f64,
    ) -> Self {
        Self {
            id: 0,
            path,
            origin,
            method,
            url: safe_url(url),
            status,
            elapsed_ms,
            timestamp: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as i64,
        }
    }
}

fn safe_url(value: &str) -> String {
    if value == "••••" {
        return value.to_owned();
    }
    let Ok(mut url) = url::Url::parse(value) else {
        return String::new();
    };
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_fragment(None);
    if url.query().is_some() {
        let names: Vec<String> = url.query_pairs().map(|(key, _)| key.into_owned()).collect();
        url.query_pairs_mut()
            .clear()
            .extend_pairs(names.iter().map(|name| (name, "***")));
    }
    url.into()
}

// The database marker and the imported rows commit together. A crash before removing
// the JSON file cannot duplicate entries or resurrect a subsequently deleted row.
pub(super) fn migrate(store: &Store, scope: &str, dir: &Path) -> Result<()> {
    let path = dir.join("history.json");
    if !store.api_history_imported(scope)? {
        let mut entries: Vec<Entry> = match fs::read(&path) {
            Ok(bytes) => {
                serde_json::from_slice(&bytes).map_err(|_| Msg::NATIVE_API_REQUEST_PRIVATE_DATA)?
            }
            Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(disk(e)),
        };
        entries.truncate(HISTORY_LIMIT);
        for entry in &mut entries {
            entry.url = safe_url(&entry.url);
        }
        store.import_api_history(scope, &entries)?;
    }
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(disk(e)),
    }
}

pub(super) fn append(store: &Store, scope: &str, dir: &Path, entry: Entry) -> Result<i64> {
    migrate(store, scope, dir)?;
    store.add_api_history(scope, &entry)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(status: u16) -> Entry {
        Entry::new(
            "r.req.json".into(),
            None,
            "GET".into(),
            "https://user:password@example.org/r?secret=private&secret=other#fragment",
            status,
            8.25,
        )
    }
    fn legacy(dir: &Path, rows: &[Entry]) {
        fs::write(dir.join("history.json"), serde_json::to_vec(rows).unwrap()).unwrap();
    }

    #[test]
    fn migrates_once_redacts_legacy_and_keeps_deletions_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("sessions.sqlite3");
        let store = Store::open(&db).unwrap();
        let mut older = entry(201);
        older.url =
            "https://user:password@example.org/r?secret=private&secret=other#fragment".into();
        let rows = [entry(202), older];
        legacy(dir.path(), &rows);
        migrate(&store, "collection-id", dir.path()).unwrap();
        assert!(!dir.path().join("history.json").exists());
        let imported = store.api_history("collection-id").unwrap();
        assert_eq!(
            imported.iter().map(|r| r.status).collect::<Vec<_>>(),
            [202, 201]
        );
        assert_eq!(
            imported[1].url,
            "https://example.org/r?secret=***&secret=***"
        );
        assert_eq!(imported[1].elapsed_ms, 8.25);
        let deleted = imported[1].id;
        store.delete_api_history("", deleted).unwrap();
        assert_eq!(store.api_history("collection-id").unwrap().len(), 2);
        store.delete_api_history("collection-id", deleted).unwrap();
        // Simulate a restored JSON file or an interrupted post-commit cleanup.
        legacy(dir.path(), &rows);
        drop(store);
        let reopened = Store::open(&db).unwrap();
        migrate(&reopened, "collection-id", dir.path()).unwrap();
        let result = reopened.api_history("collection-id").unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, imported[0].id);
    }

    #[test]
    fn migration_failure_preserves_the_file_and_can_retry_without_partial_rows() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("sessions.sqlite3")).unwrap();
        let file = dir.path().join("history.json");
        fs::write(&file, b"[").unwrap();
        assert!(migrate(&store, "", dir.path()).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"[");
        let mut bad = entry(200);
        bad.timestamp = -1;
        legacy(dir.path(), &[bad, entry(201)]);
        assert!(migrate(&store, "", dir.path()).is_err());
        assert!(file.exists());
        assert!(!store.api_history_imported("").unwrap());
        assert!(store.api_history("").unwrap().is_empty());
        legacy(dir.path(), &[entry(201)]);
        migrate(&store, "", dir.path()).unwrap();
        assert_eq!(store.api_history("").unwrap().len(), 1);
    }

    #[test]
    fn retention_is_per_scope_and_new_requests_use_only_sqlite() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("sessions.sqlite3")).unwrap();
        append(&store, "", dir.path(), entry(299)).unwrap();
        let older: Vec<_> = (0..HISTORY_LIMIT + 1).map(|_| entry(200)).collect();
        legacy(dir.path(), &older);
        append(&store, "collection-id", dir.path(), entry(201)).unwrap();
        let recent = store.api_history("collection-id").unwrap();
        assert_eq!(recent.len(), HISTORY_LIMIT);
        assert_eq!(recent[0].status, 201);
        assert_eq!(store.api_history("").unwrap()[0].status, 299);
        assert!(!dir.path().join("history.json").exists());
    }
}
