//! The transfer queue's saved jobs, one `queue:<id>` setting each, so the queue resumes after a
//! restart. `transfer:<id>` is the older form of the same record. Items changed since a job was last
//! saved whole are rows of `transfer_nodes`.
use super::{Result, Store, db_error};
use rusqlite::params;

/// The triggers drop a job's rows whenever its whole record is written or removed, so no writer
/// can leave rows behind that are older than the record, an earlier version of the app included.
/// The table is an addition an earlier version ignores: it takes up such a job from its last
/// whole record.
pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS transfer_nodes(
    job TEXT NOT NULL,
    position INTEGER NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY(job, position)) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS transfer_nodes_replaced AFTER UPDATE OF value ON settings
    WHEN NEW.key LIKE 'queue:%' BEGIN DELETE FROM transfer_nodes WHERE job=NEW.key; END;
    CREATE TRIGGER IF NOT EXISTS transfer_nodes_removed AFTER DELETE ON settings
    WHEN OLD.key LIKE 'queue:%' BEGIN DELETE FROM transfer_nodes WHERE job=OLD.key; END;";

impl Store {
    /// Bytes the saved queue takes, leaving out `key`, which is about to be replaced.
    pub(crate) fn queue_bytes_except(&self, key: &str) -> Result<usize> {
        let db = self.0.lock().unwrap();
        let size: i64 = db.query_row("SELECT COALESCE(SUM(length(CAST(value AS BLOB))),0) FROM settings WHERE key LIKE 'queue:%' AND key!=?", [key], |r| r.get(0)).map_err(db_error)?;
        Ok(size as usize)
    }
    /// Bytes every saved job takes, in either form.
    pub(crate) fn queue_bytes(&self) -> Result<usize> {
        let db = self.0.lock().unwrap();
        let size: i64 = db.query_row("SELECT COALESCE(SUM(length(CAST(value AS BLOB))),0) FROM settings WHERE key LIKE 'queue:%' OR key LIKE 'transfer:%'", [], |r| r.get(0)).map_err(db_error)?;
        Ok(size as usize)
    }
    /// Every saved job, the older form only where no newer one exists. At most 101, so a caller
    /// can tell 100 from more.
    pub(crate) fn queue_records(&self) -> Result<Vec<(String, String)>> {
        let db = self.0.lock().unwrap();
        let mut query = db.prepare("SELECT key,value FROM settings s WHERE key LIKE 'queue:%' OR (key LIKE 'transfer:%' AND NOT EXISTS (SELECT 1 FROM settings q WHERE q.key='queue:' || substr(s.key,10))) ORDER BY key LIMIT 101").map_err(db_error)?;
        query
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(db_error)?
            .collect::<std::result::Result<_, _>>()
            .map_err(db_error)
    }
    /// Items of a saved job that changed after it was saved whole, by their place in it.
    pub(crate) fn queue_nodes(&self, key: &str) -> Result<Vec<(usize, String)>> {
        let db = self.0.lock().unwrap();
        let mut query = db
            .prepare("SELECT position,value FROM transfer_nodes WHERE job=? ORDER BY position")
            .map_err(db_error)?;
        query
            .query_map([key], |r| Ok((r.get::<_, i64>(0)? as usize, r.get(1)?)))
            .map_err(db_error)?
            .collect::<std::result::Result<_, _>>()
            .map_err(db_error)
    }
    pub(crate) fn set_queue_node(&self, key: &str, position: usize, value: &str) -> Result<()> {
        let db = self.0.lock().unwrap();
        db.execute("INSERT INTO transfer_nodes(job,position,value) VALUES(?,?,?) ON CONFLICT(job,position) DO UPDATE SET value=excluded.value", params![key, position as i64, value]).map_err(db_error)?;
        Ok(())
    }
    /// Saves several jobs together or none. New jobs must not exist yet; `replace` rewrites
    /// saved ones, as a reorder does.
    pub(crate) fn save_queue_records(
        &self,
        records: &[(String, String)],
        replace: bool,
    ) -> Result<()> {
        let sql = if replace {
            "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
        } else {
            "INSERT INTO settings(key,value) VALUES(?,?)"
        };
        self.transaction(|tx| {
            for (key, value) in records {
                tx.execute(sql, [key, value]).map_err(db_error)?;
            }
            Ok(())
        })
    }
}
