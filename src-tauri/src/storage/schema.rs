use super::{
    Result, api_history, api_measurements, chats, db_error, named_workspaces, transfer_records,
};
use crate::ui_text::MessageKey as Msg;
use rusqlite::Connection;

pub(super) fn prepare(connection: &mut Connection) -> Result<()> {
    let version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(db_error)?;
    if version > 6 {
        return Err(Msg::NATIVE_STORAGE_DATABASE_CREATED_IN_THE_NEW.into());
    }
    let integrity: String = connection
        .query_row("PRAGMA quick_check", [], |r| r.get(0))
        .map_err(db_error)?;
    if integrity != "ok" {
        return Err(Msg::NATIVE_STORAGE_SESSION_DATABASE_IS_CORRUPTED_KEEP.into());
    }
    connection
        .execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;")
        .map_err(db_error)?;
    let tx = connection.transaction().map_err(db_error)?;
    tx.execute_batch("
        CREATE TABLE IF NOT EXISTS groups(id TEXT PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, data TEXT NOT NULL, group_id TEXT REFERENCES groups(id) ON DELETE SET NULL, secret_ref TEXT, last_connected INTEGER);
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS api_collections(path TEXT PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS credential_gc(id TEXT PRIMARY KEY);
        PRAGMA user_version=3;").map_err(db_error)?;
    if version < 4 {
        let has_parent: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('groups') WHERE name='parent_id')",
                [],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        if !has_parent {
            tx.execute_batch("ALTER TABLE groups ADD COLUMN parent_id TEXT REFERENCES groups(id) ON DELETE SET NULL; ALTER TABLE groups ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;").map_err(db_error)?;
        }
    }
    named_workspaces::create(&tx)?;
    tx.execute_batch(chats::SCHEMA).map_err(db_error)?;
    // Version 6 moves API history into SQLite. Older writers would recreate stale JSON.
    tx.execute_batch(api_history::SCHEMA).map_err(db_error)?;
    // Additive tables can coexist with older version 6 writers.
    tx.execute_batch(api_measurements::SCHEMA)
        .map_err(db_error)?;
    tx.execute_batch(transfer_records::SCHEMA)
        .map_err(db_error)?;
    tx.pragma_update(None, "user_version", 6)
        .map_err(db_error)?;
    tx.commit().map_err(db_error)
}
