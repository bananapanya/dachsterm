//! Store only the measurement metadata and numeric exchange samples supplied by the HTTP engine.
use super::{Result, Store, db_error};
use crate::ui_text::MessageKey as Msg;
use rusqlite::params;
use serde_json::Value;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS api_measurement_runs(
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE, summary TEXT NOT NULL, samples TEXT NOT NULL
    );";

fn decode(json: String) -> Result<Value> {
    serde_json::from_str(&json)
        .map_err(|_| Msg::NATIVE_STORAGE_FAILED_TO_PERFORM_SESSION_DATABASE.into())
}

impl Store {
    pub(crate) fn save_measurement(&self, id: &str, summary: &str, samples: &str) -> Result<()> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        tx.execute(
            "INSERT INTO api_measurement_runs(id,summary,samples) VALUES (?1,?2,?3)",
            params![id, summary, samples],
        )
        .map_err(db_error)?;
        tx.execute(
            "DELETE FROM api_measurement_runs WHERE seq <=
            (SELECT seq FROM api_measurement_runs ORDER BY seq DESC LIMIT 1 OFFSET 50)",
            [],
        )
        .map_err(db_error)?;
        tx.commit().map_err(db_error)
    }

    pub(crate) fn measurement_history(&self) -> Result<Vec<Value>> {
        let db = self.0.lock().unwrap();
        let mut query = db
            .prepare("SELECT summary FROM api_measurement_runs ORDER BY seq DESC LIMIT 50")
            .map_err(db_error)?;
        let rows = query
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(db_error)?;
        rows.map(|row| decode(row.map_err(db_error)?)).collect()
    }

    pub(crate) fn measurement_run(&self, id: &str) -> Result<Value> {
        let (summary, samples): (String, String) = self
            .0
            .lock()
            .unwrap()
            .query_row(
                "SELECT summary,samples FROM api_measurement_runs WHERE id=?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(db_error)?;
        Ok(serde_json::json!({"summary":decode(summary)?, "samples":decode(samples)?}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measurement_history_retains_fifty_runs_and_recovers_after_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("sessions.sqlite3");
        {
            let store = Store::open(&path).unwrap();
            for i in 0..52 {
                let id = i.to_string();
                store
                    .save_measurement(&id, &serde_json::json!({"id":id}).to_string(), "[]")
                    .unwrap();
            }
        }
        let store = Store::open(&path).unwrap();
        let rows = store.measurement_history().unwrap();
        assert_eq!(rows.len(), 50);
        assert_eq!(rows[0]["id"], "51");
        assert_eq!(rows[49]["id"], "2");
        assert!(store.measurement_run("1").is_err());
        assert_eq!(
            store.measurement_run("2").unwrap()["samples"],
            serde_json::json!([])
        );
    }
}
