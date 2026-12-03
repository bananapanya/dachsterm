//! How the rest of the app reaches the database without holding its connection: a write that
//! must land whole runs in one transaction here, and the lock is released when it returns.
use super::{Result, Store, db_error};
use rusqlite::Transaction;

/// What the diagnostics export says about the database.
pub struct Health {
    pub ok: bool,
    pub version: Option<i64>,
    pub profiles: i64,
    pub groups: i64,
}

impl Store {
    /// Runs `work` in one transaction and commits it; an error from `work` rolls everything back.
    /// `work` only runs SQL: nothing slow may wait inside while the connection is locked.
    pub(crate) fn transaction<T>(&self, work: impl FnOnce(&Transaction) -> Result<T>) -> Result<T> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        let value = work(&tx)?;
        tx.commit().map_err(db_error)?;
        Ok(value)
    }

    pub(crate) fn health(&self) -> Health {
        let db = self.0.lock().unwrap();
        let count = |table: &str| {
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
                .unwrap_or(0)
        };
        Health {
            ok: db
                .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
                .is_ok_and(|s| s == "ok"),
            version: db.query_row("PRAGMA user_version", [], |r| r.get(0)).ok(),
            profiles: count("profiles"),
            groups: count("groups"),
        }
    }
}

#[cfg(test)]
impl Store {
    /// The credential references waiting for removal, in order.
    pub(crate) fn journaled(&self) -> Vec<String> {
        let db = self.0.lock().unwrap();
        let mut statement = db
            .prepare("SELECT id FROM credential_gc ORDER BY id")
            .unwrap();
        statement
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap()
    }
}
