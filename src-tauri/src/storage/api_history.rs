use super::{Result, Store, db_error};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};

pub(crate) const HISTORY_LIMIT: usize = 500;
pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS api_history_scopes(scope TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE IF NOT EXISTS api_request_history(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL REFERENCES api_history_scopes(scope),
        path TEXT NOT NULL, origin TEXT, method TEXT NOT NULL, url TEXT NOT NULL,
        status INTEGER NOT NULL, elapsed_ms REAL NOT NULL, timestamp INTEGER NOT NULL CHECK(timestamp >= 0)
    );
    CREATE INDEX IF NOT EXISTS api_request_history_recent ON api_request_history(scope, id DESC);";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryEntry {
    #[serde(skip_deserializing)]
    pub(crate) id: i64,
    pub(crate) path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) origin: Option<String>,
    pub(crate) method: String,
    pub(crate) url: String,
    pub(crate) status: u16,
    pub(crate) elapsed_ms: f64,
    pub(crate) timestamp: i64,
}

fn insert(db: &Connection, scope: &str, entry: &ApiHistoryEntry) -> rusqlite::Result<usize> {
    db.execute(
        "INSERT INTO api_request_history(scope,path,origin,method,url,status,elapsed_ms,timestamp)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![
            scope,
            entry.path,
            entry.origin,
            entry.method,
            entry.url,
            entry.status,
            entry.elapsed_ms,
            entry.timestamp
        ],
    )
}

impl Store {
    pub(crate) fn api_history_imported(&self, scope: &str) -> Result<bool> {
        self.0
            .lock()
            .unwrap()
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM api_history_scopes WHERE scope=?1)",
                [scope],
                |row| row.get(0),
            )
            .map_err(db_error)
    }

    pub(crate) fn import_api_history(
        &self,
        scope: &str,
        newest_first: &[ApiHistoryEntry],
    ) -> Result<()> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        let inserted = tx
            .execute(
                "INSERT OR IGNORE INTO api_history_scopes(scope) VALUES (?1)",
                [scope],
            )
            .map_err(db_error)?;
        if inserted != 0 {
            for entry in newest_first.iter().take(HISTORY_LIMIT).rev() {
                insert(&tx, scope, entry).map_err(db_error)?;
            }
        }
        tx.commit().map_err(db_error)
    }

    pub(crate) fn add_api_history(&self, scope: &str, entry: &ApiHistoryEntry) -> Result<i64> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        insert(&tx, scope, entry).map_err(db_error)?;
        let id = tx.last_insert_rowid();
        tx.execute(
            "DELETE FROM api_request_history WHERE scope=?1 AND id <=
             (SELECT id FROM api_request_history WHERE scope=?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)",
            params![scope, HISTORY_LIMIT as i64],
        ).map_err(db_error)?;
        tx.commit().map_err(db_error)?;
        Ok(id)
    }

    pub(crate) fn api_history(&self, scope: &str) -> Result<Vec<ApiHistoryEntry>> {
        let db = self.0.lock().unwrap();
        let mut query = db
            .prepare(
                "SELECT id,path,origin,method,url,status,elapsed_ms,timestamp
            FROM api_request_history WHERE scope=?1 ORDER BY id DESC LIMIT ?2",
            )
            .map_err(db_error)?;
        query
            .query_map(params![scope, HISTORY_LIMIT as i64], |row| {
                Ok(ApiHistoryEntry {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    origin: row.get(2)?,
                    method: row.get(3)?,
                    url: row.get(4)?,
                    status: row.get(5)?,
                    elapsed_ms: row.get(6)?,
                    timestamp: row.get(7)?,
                })
            })
            .map_err(db_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_error)
    }

    pub(crate) fn delete_api_history(&self, scope: &str, id: i64) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute(
                "DELETE FROM api_request_history WHERE scope=?1 AND id=?2",
                params![scope, id],
            )
            .map_err(db_error)?;
        Ok(())
    }
}
