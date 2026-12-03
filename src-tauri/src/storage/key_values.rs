//! The `settings` table: one JSON value per key.
use super::{Result, Store, db_error};
use crate::{tunnels::Config, ui_text::MessageKey as Msg};
use rusqlite::{OptionalExtension, params};

impl Store {
    /// The saved value, or `"null"` when the key was never saved.
    pub fn setting(&self, key: &str) -> Result<String> {
        self.0
            .lock()
            .unwrap()
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()
            .map_err(db_error)
            .map(|v| v.unwrap_or("null".into()))
    }
    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.0.lock().unwrap().execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![key,value]).map_err(db_error)?;
        Ok(())
    }
    pub(crate) fn remove_setting(&self, key: &str) -> Result<()> {
        (self.0.lock().unwrap())
            .execute("DELETE FROM settings WHERE key=?", [key])
            .map_err(db_error)?;
        Ok(())
    }
    /// Saved tunnels; none when the list was never saved. A damaged list is an error, not an
    /// empty one: saving over it would lose every tunnel the user still expects.
    pub fn tunnel_configs(&self) -> Result<Vec<Config>> {
        let value = self.setting("tunnels")?;
        if value == "null" {
            return Ok(Vec::new());
        }
        serde_json::from_str(&value)
            .map_err(|_| Msg::NATIVE_SETTINGS_SAVED_TUNNEL_SETTINGS_ARE_DAMAGED.into())
    }
}
