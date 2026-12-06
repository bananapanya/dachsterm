use super::{Result, Store, db_error};

impl Store {
    pub(crate) fn api_collection_paths(&self) -> Result<Vec<String>> {
        let db = self.0.lock().unwrap();
        let mut query = db
            .prepare("SELECT path FROM api_collections ORDER BY rowid")
            .map_err(db_error)?;
        query
            .query_map([], |row| row.get(0))
            .map_err(db_error)?
            .collect::<rusqlite::Result<_>>()
            .map_err(db_error)
    }

    pub(crate) fn register_api_collection(&self, path: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO api_collections(path) VALUES (?1) ON CONFLICT(path) DO NOTHING",
                [path],
            )
            .map_err(db_error)?;
        Ok(())
    }

    pub(crate) fn forget_api_collection(&self, path: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute("DELETE FROM api_collections WHERE path=?1", [path])
            .map_err(db_error)?;
        Ok(())
    }

    pub(crate) fn has_api_collection(&self, path: &str) -> Result<bool> {
        self.0
            .lock()
            .unwrap()
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM api_collections WHERE path=?1)",
                [path],
                |row| row.get(0),
            )
            .map_err(db_error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_collection_paths_keep_open_order_across_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("db");
        let store = Store::open(&db).unwrap();
        for path in ["second", "first", "second"] {
            store.register_api_collection(path).unwrap();
        }
        drop(store);
        let reopened = Store::open(&db).unwrap();
        assert_eq!(
            reopened.api_collection_paths().unwrap(),
            ["second", "first"]
        );
        reopened.forget_api_collection("second").unwrap();
        assert!(!reopened.has_api_collection("second").unwrap());
        assert_eq!(reopened.api_collection_paths().unwrap(), ["first"]);
    }
}
