//! Chats the app has run (AC.9): where each ran, the agent's session to continue it with, and the
//! runner folder on the server while one may be there. Never the conversation itself: the server's
//! log and the agent's own record keep that (design §9.1).
use super::{Result, Store, db_error};
use rusqlite::{OptionalExtension, Row, params};
use serde::Serialize;

/// Added in schema version 5. A chat goes with its saved session; one on this PC has none.
pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS chats(
    id TEXT PRIMARY KEY,
    profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
    program TEXT NOT NULL,
    folder TEXT NOT NULL,
    session TEXT,
    runner TEXT,
    stop INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    used_at INTEGER NOT NULL);";

/// Chats kept once their runner is gone. A runner that may still be on a server keeps its row
/// until it is stopped, so it is never forgotten there.
const KEPT: i64 = 100;
/// Chats the list offers.
const LISTED: i64 = 50;

/// A chat as the list shows it and as continuing it needs.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatRecord {
    pub id: String,
    /// The saved session it ran through, or none for this PC.
    pub profile_id: Option<String>,
    pub program: String,
    pub folder: String,
    /// The agent's session or thread, once it named one.
    pub session: Option<String>,
    /// The runner folder on the server, while one may be there.
    pub runner: Option<String>,
    pub used_at: i64,
}

const COLUMNS: &str = "id,profile_id,program,folder,session,runner,used_at";

fn record(row: &Row) -> rusqlite::Result<ChatRecord> {
    Ok(ChatRecord {
        id: row.get(0)?,
        profile_id: row.get(1)?,
        program: row.get(2)?,
        folder: row.get(3)?,
        session: row.get(4)?,
        runner: row.get(5)?,
        used_at: row.get(6)?,
    })
}

impl Store {
    /// Records a chat that started, or the new runner of one that goes on. `session` is the one it
    /// continues, if any; the agent names its own later (`chat_named`).
    pub fn chat_started(&self, chat: &ChatRecord) -> Result<()> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        tx.execute(
            "INSERT INTO chats(id,profile_id,program,folder,session,runner,created_at,used_at)
             VALUES(?1,?2,?3,?4,?5,?6,unixepoch(),unixepoch())
             ON CONFLICT(id) DO UPDATE SET runner=excluded.runner,
               session=COALESCE(excluded.session,chats.session), stop=0, hidden=0,
               used_at=unixepoch()",
            params![
                chat.id,
                chat.profile_id,
                chat.program,
                chat.folder,
                chat.session,
                chat.runner
            ],
        )
        .map_err(db_error)?;
        tx.execute(
            "DELETE FROM chats WHERE runner IS NULL AND id NOT IN
             (SELECT id FROM chats ORDER BY used_at DESC, rowid DESC LIMIT ?)",
            [KEPT],
        )
        .map_err(db_error)?;
        tx.commit().map_err(db_error)
    }

    /// The agent named its session, which continuing the chat later needs.
    pub fn chat_named(&self, id: &str, session: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute(
                "UPDATE chats SET session=?2 WHERE id=?1",
                params![id, session],
            )
            .map_err(db_error)?;
        Ok(())
    }

    /// The chat was opened again from the list.
    pub fn chat_used(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute("UPDATE chats SET used_at=unixepoch() WHERE id=?", [id])
            .map_err(db_error)?;
        Ok(())
    }

    /// `runner` is gone from the server. A chat taken off the list goes with it.
    pub fn chat_runner_gone(&self, id: &str, runner: &str) -> Result<()> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        tx.execute(
            "UPDATE chats SET runner=NULL, stop=0 WHERE id=?1 AND runner=?2",
            params![id, runner],
        )
        .map_err(db_error)?;
        tx.execute(
            "DELETE FROM chats WHERE id=? AND hidden=1 AND runner IS NULL",
            [id],
        )
        .map_err(db_error)?;
        tx.commit().map_err(db_error)
    }

    /// The chat was closed while its server was out of reach: the next chat there stops the runner.
    pub fn chat_stop_later(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute(
                "UPDATE chats SET stop=1 WHERE id=? AND runner IS NOT NULL",
                [id],
            )
            .map_err(db_error)?;
        Ok(())
    }

    /// Takes a chat off the list. A runner that may still be on the server is stopped with the
    /// next chat there, and the row goes then.
    pub fn chat_forget(&self, id: &str) -> Result<()> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        tx.execute(
            "UPDATE chats SET hidden=1, stop=1 WHERE id=? AND runner IS NOT NULL",
            [id],
        )
        .map_err(db_error)?;
        tx.execute("DELETE FROM chats WHERE id=? AND runner IS NULL", [id])
            .map_err(db_error)?;
        tx.commit().map_err(db_error)
    }

    /// The chats the list offers, last used first: those that can be continued or read again.
    pub fn chat_history(&self) -> Result<Vec<ChatRecord>> {
        let db = self.0.lock().unwrap();
        let mut statement = db
            .prepare(&format!(
                "SELECT {COLUMNS} FROM chats WHERE hidden=0
                 AND (session IS NOT NULL OR runner IS NOT NULL)
                 ORDER BY used_at DESC, rowid DESC LIMIT ?"
            ))
            .map_err(db_error)?;
        let rows = statement
            .query_map([LISTED], record)
            .map_err(db_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_error)?;
        Ok(rows)
    }

    pub fn chat(&self, id: &str) -> Result<Option<ChatRecord>> {
        self.0
            .lock()
            .unwrap()
            .query_row(
                &format!("SELECT {COLUMNS} FROM chats WHERE id=?"),
                [id],
                record,
            )
            .optional()
            .map_err(db_error)
    }

    /// Runners on `profile`'s server that are waiting to be stopped, by chat.
    pub fn chats_to_stop(&self, profile: &str) -> Result<Vec<(String, String)>> {
        let db = self.0.lock().unwrap();
        let mut statement = db
            .prepare(
                "SELECT id,runner FROM chats WHERE profile_id=? AND stop=1 AND runner IS NOT NULL",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map([profile], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(db_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_error)?;
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::tests::profile;

    fn store() -> (tempfile::TempDir, Store, String) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("chats.db")).unwrap();
        let saved = store.save(profile(), None).unwrap();
        (dir, store, saved.id)
    }

    fn chat(id: &str, profile: Option<&str>, runner: Option<&str>) -> ChatRecord {
        ChatRecord {
            id: id.into(),
            profile_id: profile.map(String::from),
            program: "claude".into(),
            folder: "/srv/app".into(),
            session: None,
            runner: runner.map(String::from),
            used_at: 0,
        }
    }

    #[test]
    fn lists_chats_that_can_go_on_and_keeps_their_session() {
        let (_dir, store, profile) = store();
        store
            .chat_started(&chat("a", Some(&profile), Some("r1")))
            .unwrap();
        store.chat_started(&chat("local", None, None)).unwrap();
        // A chat on this PC that never named a session has nothing to continue.
        let listed: Vec<_> = store.chat_history().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].runner.as_deref(), Some("r1"));
        store.chat_named("local", "s-local").unwrap();
        store.chat_named("a", "s-a").unwrap();
        // A new runner for the same chat keeps the session it named.
        store
            .chat_started(&chat("a", Some(&profile), Some("r2")))
            .unwrap();
        let a = store.chat("a").unwrap().unwrap();
        assert_eq!(
            (a.session.as_deref(), a.runner.as_deref()),
            (Some("s-a"), Some("r2"))
        );
        assert_eq!(store.chat_history().unwrap().len(), 2);
        // The old runner going away does not touch the new one.
        store.chat_runner_gone("a", "r1").unwrap();
        assert_eq!(
            store.chat("a").unwrap().unwrap().runner.as_deref(),
            Some("r2")
        );
    }

    #[test]
    fn a_runner_out_of_reach_is_stopped_later_and_a_forgotten_chat_goes_then() {
        let (_dir, store, profile) = store();
        store
            .chat_started(&chat("a", Some(&profile), Some("r1")))
            .unwrap();
        store
            .chat_started(&chat("b", Some(&profile), Some("r2")))
            .unwrap();
        store.chat_stop_later("a").unwrap();
        store.chat_forget("b").unwrap();
        let mut waiting = store.chats_to_stop(&profile).unwrap();
        waiting.sort();
        assert_eq!(
            waiting,
            [("a".into(), "r1".into()), ("b".into(), "r2".into())]
        );
        assert_eq!(store.chat_history().unwrap().len(), 1);
        store.chat_runner_gone("a", "r1").unwrap();
        store.chat_runner_gone("b", "r2").unwrap();
        assert!(store.chats_to_stop(&profile).unwrap().is_empty());
        // The stopped chat stays to be continued; the forgotten one is gone.
        assert!(store.chat("a").unwrap().is_some());
        assert!(store.chat("b").unwrap().is_none());
        store.chat_forget("a").unwrap();
        assert!(store.chat("a").unwrap().is_none());
    }

    #[test]
    fn deleting_the_session_deletes_its_chats() {
        let (_dir, store, profile) = store();
        store
            .chat_started(&chat("a", Some(&profile), Some("r1")))
            .unwrap();
        store.delete(&profile).unwrap();
        assert!(store.chat("a").unwrap().is_none());
    }
}
