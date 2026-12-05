//! Named workspaces (IX.9): the terminal and chat tabs of a window, where they sat and which saved
//! tunnels started with them, kept under a name. Only identifiers, positions, folders and names are
//! kept: a session's ID, never its secret or a reference to one, and no command or output.
//! One row per workspace; the layout tree is one JSON value because it is always read and written
//! whole. Adding this table changes no existing one, so the schema version stays: an older app
//! ignores a table it does not know. A change to this table's columns raises the version.
//! Format 2 (AW.12) adds the agent a terminal tab ran, a chat's history entry and the independent
//! windows. A format 1 row reads as it is; an older app refuses format 2 as newer.
use super::{Result, Store, db_error};
use crate::ui_text::MessageKey as Msg;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

const MAX_WORKSPACES: i64 = 50;
const MAX_NAME: usize = 60;
const MAX_LABEL: usize = 100;
const MAX_TABS: usize = 64;
const MAX_GROUPS: usize = 64;
const MAX_DEPTH: usize = 8;
const MAX_FOLDERS: usize = 50;
const MAX_TUNNELS: usize = 128;
const MAX_PATH: usize = 4096;
const MAX_ID: usize = 300;
const MAX_DATA: usize = 64 * 1024;
/// The format this app writes in `data`. A newer one is not read down.
const FORMAT: u32 = 2;
const MAX_WINDOWS: usize = 16;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Data {
    pub v: u32,
    pub root: Node,
    /// The focused group's number, counting groups depth first.
    pub focused: usize,
    /// Saved tunnel configurations to start once their session's tab connects.
    pub tunnels: Vec<String>,
    pub folders: Vec<Folder>,
    /// Independent windows, one tab each (format 2). The main window's `root` may then be empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub windows: Vec<Window>,
}

/// An independent terminal window: its tab, and where it was on screen when that is known.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Window {
    pub tab: Tab,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds: Option<Bounds>,
}

/// A window's place and inner size in logical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentProgram {
    Claude,
    Codex,
}

/// The agent a terminal tab ran (format 2): its program, the conversation when known, and the mode
/// the app started it in. Never a command line: the app builds the line again from these.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Agent {
    pub program: AgentProgram,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    /// It joined the agent channel (AW.10). Only the choice: a restored tab joins with a new token.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub channel: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Node {
    Group {
        tabs: Vec<Tab>,
        /// The shown tab's position in `tabs`.
        active: usize,
    },
    Split {
        dir: Dir,
        sizes: Vec<f64>,
        children: Vec<Node>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Dir {
    Row,
    Column,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Tab {
    /// A saved connection: SSH, FTP, Telnet or serial.
    Saved {
        #[serde(rename = "profileId")]
        profile_id: String,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        folder: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<Agent>,
    },
    /// One of this PC's shells, or the local cluster on one.
    Local {
        #[serde(rename = "targetId")]
        target_id: String,
        label: String,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        cluster: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        folder: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<Agent>,
    },
    /// An agent chat: a new conversation, or with `history` the chat the app ran before (AC.9).
    Chat {
        place: ChatPlace,
        label: String,
        folder: String,
        program: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        history: Option<String>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum ChatPlace {
    Ssh {
        #[serde(rename = "profileId")]
        profile_id: String,
    },
    Local {},
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Folder {
    pub name: String,
    pub place: FolderPlace,
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum FolderPlace {
    Saved {
        #[serde(rename = "profileId")]
        profile_id: String,
    },
    Local {
        #[serde(rename = "targetId")]
        target_id: String,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub updated: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub updated: i64,
    pub data: Data,
}

const INVALID: Msg = Msg::NATIVE_NAMED_WORKSPACES_INVALID;
const NEWER: Msg = Msg::NATIVE_NAMED_WORKSPACES_NEWER_VERSION;

fn plain(text: &str, max: usize) -> bool {
    !text.is_empty() && text.len() <= max && !text.chars().any(char::is_control)
}
fn path(text: &str) -> bool {
    text.len() <= MAX_PATH && !text.chars().any(char::is_control)
}

/// A name as the app shows it: trimmed, 1 to 60 characters, no control characters.
pub fn checked_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
        return Err(Msg::NATIVE_NAMED_WORKSPACES_NAME_LENGTH.into());
    }
    Ok(name.into())
}

/// A conversation is typed at a prompt to continue it, so only a UUID is kept; a mode is an ID of
/// the app's own start options.
pub fn check_agent(agent: &Agent) -> bool {
    let uuid = |s: &String| {
        uuid::Uuid::parse_str(s).is_ok_and(|u| u.hyphenated().to_string() == s.to_lowercase())
    };
    let mode = |m: &String| {
        (1..=32).contains(&m.len())
            && m.starts_with(|c: char| c.is_ascii_lowercase())
            && m.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
    };
    agent.session.iter().all(uuid) && agent.mode.iter().all(mode)
}

/// Whether a tab uses a part only format 2 has.
fn newer_parts(tab: &Tab) -> bool {
    match tab {
        Tab::Saved { agent, .. } | Tab::Local { agent, .. } => agent.is_some(),
        Tab::Chat { history, .. } => history.is_some(),
    }
}

fn check_tab(tab: &Tab) -> bool {
    match tab {
        Tab::Saved {
            profile_id,
            label,
            folder,
            agent,
        } => {
            plain(profile_id, MAX_ID)
                && plain(label, MAX_LABEL)
                && folder.iter().all(|f| plain(f, MAX_PATH))
                && agent.iter().all(check_agent)
        }
        Tab::Local {
            target_id,
            label,
            folder,
            agent,
            ..
        } => {
            plain(target_id, MAX_ID)
                && plain(label, MAX_LABEL)
                && folder.iter().all(|f| plain(f, MAX_PATH))
                && agent.iter().all(check_agent)
        }
        Tab::Chat {
            place,
            label,
            folder,
            program,
            history,
        } => {
            let place = match place {
                ChatPlace::Ssh { profile_id } => plain(profile_id, MAX_ID),
                ChatPlace::Local {} => true,
            };
            place
                && plain(label, MAX_LABEL)
                && path(folder)
                && plain(program, 64)
                && history.iter().all(|h| plain(h, MAX_ID))
        }
    }
}

/// A window keeps one tab on a saved connection, the only kind that moves to a window of its own.
fn check_window(window: &Window) -> bool {
    let bounds = window.bounds.iter().all(|b| {
        [b.x, b.y, b.width, b.height]
            .iter()
            .all(|v| v.is_finite() && v.abs() <= 100_000.0)
            && b.width > 0.0
            && b.height > 0.0
    });
    matches!(window.tab, Tab::Saved { .. }) && check_tab(&window.tab) && bounds
}

/// Collects every tab of a tree, to see which format parts it uses.
fn tabs_of<'a>(node: &'a Node, out: &mut Vec<&'a Tab>) {
    match node {
        Node::Group { tabs, .. } => out.extend(tabs),
        Node::Split { children, .. } => children.iter().for_each(|c| tabs_of(c, out)),
    }
}

/// Counts groups and tabs, and checks every node on the way.
fn check_node(node: &Node, depth: usize, groups: &mut usize, tabs: &mut usize) -> bool {
    if depth > MAX_DEPTH {
        return false;
    }
    match node {
        Node::Group { tabs: list, active } => {
            *groups += 1;
            *tabs += list.len();
            // An empty main window is the root group alone, left by tabs that all went to windows.
            (!list.is_empty() || depth == 0 && *active == 0)
                && (*active < list.len() || list.is_empty())
                && list.iter().all(check_tab)
        }
        Node::Split {
            sizes, children, ..
        } => {
            children.len() >= 2
                && sizes.len() == children.len()
                && sizes.iter().all(|s| s.is_finite() && *s > 0.0)
                && children
                    .iter()
                    .all(|child| check_node(child, depth + 1, groups, tabs))
        }
    }
}

/// Everything a saved workspace must hold, checked on save and again on every read.
pub fn validate(data: &Data) -> Result<()> {
    if data.v > FORMAT {
        return Err(NEWER.into());
    }
    let (mut groups, mut tabs) = (0, 0);
    let folders_ok = data.folders.len() <= MAX_FOLDERS
        && data.folders.iter().all(|f| {
            let place = match &f.place {
                FolderPlace::Saved { profile_id } => plain(profile_id, MAX_ID),
                FolderPlace::Local { target_id } => plain(target_id, MAX_ID),
            };
            place
                && f.name.chars().count() <= MAX_NAME
                && plain(&f.name, MAX_LABEL * 4)
                && plain(&f.path, MAX_PATH)
        })
        && data.folders.iter().enumerate().all(|(i, f)| {
            !data.folders[..i]
                .iter()
                .any(|o| o.place == f.place && o.path == f.path)
        });
    let mut kept = Vec::new();
    tabs_of(&data.root, &mut kept);
    kept.extend(data.windows.iter().map(|w| &w.tab));
    let newer = !data.windows.is_empty() || kept.into_iter().any(newer_parts);
    let shape = check_node(&data.root, 0, &mut groups, &mut tabs);
    let empty_root = tabs == 0;
    tabs += data.windows.len();
    let ok = (data.v == FORMAT || data.v == 1 && !newer)
        && shape
        && (!empty_root || !data.windows.is_empty())
        && data.windows.len() <= MAX_WINDOWS
        && data.windows.iter().all(check_window)
        && groups <= MAX_GROUPS
        && (1..=MAX_TABS).contains(&tabs)
        && data.focused < groups
        && data.tunnels.len() <= MAX_TUNNELS
        && data.tunnels.iter().all(|t| plain(t, MAX_ID))
        && folders_ok;
    if !ok {
        return Err(INVALID.into());
    }
    let size = serde_json::to_string(data)
        .map_err(|_| INVALID.text())?
        .len();
    if size > MAX_DATA {
        return Err(Msg::NATIVE_NAMED_WORKSPACES_TOO_LARGE.into());
    }
    Ok(())
}

/// Reads what the app sent. Unknown fields are refused, so nothing beyond the format is kept.
pub fn parse(value: serde_json::Value) -> Result<Data> {
    if value["v"].as_u64().is_some_and(|v| v > u64::from(FORMAT)) {
        return Err(NEWER.into());
    }
    let data: Data = serde_json::from_value(value).map_err(|_| INVALID.text())?;
    validate(&data)?;
    Ok(data)
}

/// Creates the tables inside `Store::open`'s schema transaction: the named workspaces, and the one
/// unnamed row of the last work (AW.12, `last_work.rs`), which the named list never shows.
pub(super) fn create(tx: &rusqlite::Transaction) -> Result<()> {
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS named_workspaces(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, data TEXT NOT NULL, updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS last_work(slot INTEGER PRIMARY KEY CHECK(slot=0), data TEXT NOT NULL, updated INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0);",
    )
    .map_err(db_error)
}

/// Reads a stored `data` value. A damaged one is an error that names it, never an empty workspace.
pub(super) fn read_stored(text: &str, name: &str) -> Result<Data> {
    let damaged = || Msg::NATIVE_NAMED_WORKSPACES_DAMAGED.format(&[("name", &name)]);
    let value: serde_json::Value = serde_json::from_str(text).map_err(|_| damaged())?;
    if value["v"].as_u64().is_some_and(|v| v > u64::from(FORMAT)) {
        return Err(NEWER.into());
    }
    let data: Data = serde_json::from_value(value).map_err(|_| damaged())?;
    validate(&data).map_err(|_| damaged())?;
    Ok(data)
}

impl Store {
    pub fn named_workspaces(&self) -> Result<Vec<Entry>> {
        let db = self.0.lock().unwrap();
        db.prepare("SELECT id,name,updated FROM named_workspaces ORDER BY name")
            .map_err(db_error)?
            .query_map([], |r| {
                Ok(Entry {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    updated: r.get(2)?,
                })
            })
            .map_err(db_error)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(db_error)
    }

    /// A damaged row is an error that names it, never an empty workspace.
    pub fn named_workspace(&self, id: &str) -> Result<Workspace> {
        let row = self
            .0
            .lock()
            .unwrap()
            .query_row(
                "SELECT name,data,updated FROM named_workspaces WHERE id=?",
                [id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(db_error)?;
        let (name, data, updated) = row.ok_or(Msg::NATIVE_NAMED_WORKSPACES_NOT_FOUND.text())?;
        let data = read_stored(&data, &name)?;
        Ok(Workspace {
            id: id.into(),
            name,
            updated,
            data,
        })
    }

    /// Creates a workspace when `id` is None, or replaces that one's name and data. Callers hold
    /// `AppState.mutation`.
    pub fn save_named_workspace(&self, id: Option<&str>, name: &str, data: &Data) -> Result<Entry> {
        let name = checked_name(name)?;
        validate(data)?;
        let text = serde_json::to_string(data).map_err(|_| INVALID.text())?;
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction().map_err(db_error)?;
        let same: Option<String> = tx
            .query_row(
                "SELECT id FROM named_workspaces WHERE name=?",
                [&name],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_error)?;
        if same.is_some_and(|other| Some(other.as_str()) != id) {
            return Err(Msg::NATIVE_NAMED_WORKSPACES_SAME_NAME.into());
        }
        let id = match id {
            Some(id) => {
                let changed = tx
                    .execute(
                        "UPDATE named_workspaces SET name=?1,data=?2,updated=unixepoch() WHERE id=?3",
                        params![name, text, id],
                    )
                    .map_err(db_error)?;
                if changed == 0 {
                    return Err(Msg::NATIVE_NAMED_WORKSPACES_NOT_FOUND.into());
                }
                id.to_string()
            }
            None => {
                let count: i64 = tx
                    .query_row("SELECT count(*) FROM named_workspaces", [], |r| r.get(0))
                    .map_err(db_error)?;
                if count >= MAX_WORKSPACES {
                    return Err(Msg::NATIVE_NAMED_WORKSPACES_AT_MOST50.into());
                }
                let id = uuid::Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO named_workspaces(id,name,data,updated) VALUES(?1,?2,?3,unixepoch())",
                    params![id, name, text],
                )
                .map_err(db_error)?;
                id
            }
        };
        let updated = tx
            .query_row(
                "SELECT updated FROM named_workspaces WHERE id=?",
                [&id],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        tx.commit().map_err(db_error)?;
        Ok(Entry { id, name, updated })
    }

    /// Removing one that is already gone succeeds. Callers hold `AppState.mutation`.
    pub fn delete_named_workspace(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .execute("DELETE FROM named_workspaces WHERE id=?", [id])
            .map_err(db_error)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        (dir, store)
    }
    fn sample() -> serde_json::Value {
        json!({
            "v": 1,
            "root": { "type": "split", "dir": "row", "sizes": [0.4, 0.6], "children": [
                { "type": "group", "active": 1, "tabs": [
                    { "kind": "saved", "profileId": "p1", "label": "prod", "folder": "/srv/app" },
                    { "kind": "local", "targetId": "default-shell", "label": "zsh", "cluster": true }
                ]},
                { "type": "group", "active": 0, "tabs": [
                    { "kind": "chat", "place": { "kind": "ssh", "profileId": "p1" }, "label": "prod", "folder": "", "program": "claude" },
                    { "kind": "chat", "place": { "kind": "local" }, "label": "이 PC", "folder": "/tmp", "program": "codex" }
                ]}
            ]},
            "focused": 1,
            "tunnels": ["t1"],
            "folders": [{ "name": "로그", "place": { "kind": "local", "targetId": "wsl:Ubuntu" }, "path": "/var/log" }]
        })
    }
    fn with(change: impl FnOnce(&mut serde_json::Value)) -> serde_json::Value {
        let mut value = sample();
        change(&mut value);
        value
    }
    fn version(store: &Store) -> i64 {
        store
            .0
            .lock()
            .unwrap()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn round_trip_keeps_only_the_format() {
        let (_dir, store) = store();
        let data = parse(sample()).unwrap();
        let entry = store.save_named_workspace(None, "  운영  ", &data).unwrap();
        assert_eq!(entry.name, "운영");
        let read = store.named_workspace(&entry.id).unwrap();
        assert_eq!(read.data, data);
        assert_eq!(store.named_workspaces().unwrap(), vec![entry.clone()]);
        let stored: String = store
            .0
            .lock()
            .unwrap()
            .query_row("SELECT data FROM named_workspaces", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&stored).unwrap(),
            sample()
        );
    }

    #[test]
    fn unknown_fields_and_bad_shapes_are_refused() {
        let bad = [
            with(|v| v["secret"] = json!("x")),
            with(|v| v["root"]["children"][0]["tabs"][0]["password"] = json!("x")),
            with(|v| v["root"]["children"][1]["tabs"][0]["place"]["secretRef"] = json!("x")),
            with(|v| v["folders"][0]["token"] = json!("x")),
            with(|v| v["v"] = json!(0)),
            with(|v| v["focused"] = json!(2)),
            with(|v| v["root"]["children"][0]["active"] = json!(2)),
            with(|v| v["root"]["children"][0]["tabs"] = json!([])),
            with(|v| v["root"]["sizes"] = json!([1.0])),
            with(|v| v["root"]["sizes"] = json!([0.0, 1.0])),
            with(|v| v["root"]["children"] = json!([v["root"]["children"][0].clone()])),
            with(|v| v["root"]["children"][0]["tabs"][0]["folder"] = json!("/a\nrm -rf /")),
            with(|v| v["root"]["children"][0]["tabs"][0]["kind"] = json!("pod")),
            with(|v| v["folders"] = json!([v["folders"][0].clone(), v["folders"][0].clone()])),
        ];
        for value in bad {
            assert_eq!(parse(value).unwrap_err(), INVALID.text());
        }
    }

    #[test]
    fn limits_hold() {
        let tab = json!({ "kind": "local", "targetId": "default-shell", "label": "zsh" });
        let many = with(|v| {
            v["root"] = json!({ "type": "group", "active": 0, "tabs": vec![tab.clone(); 65] })
        });
        assert!(parse(many).is_err());
        let mut deep = json!({ "type": "group", "active": 0, "tabs": [tab.clone()] });
        for _ in 0..9 {
            deep = json!({ "type": "split", "dir": "row", "sizes": [1, 1], "children": [deep, { "type": "group", "active": 0, "tabs": [tab.clone()] }] });
        }
        assert!(parse(with(|v| v["root"] = deep)).is_err());
        assert!(
            parse(with(|v| v["v"] = json!(3)))
                .unwrap_err()
                .contains("더 새로운 버전")
        );
        assert!(checked_name(&"가".repeat(61)).is_err());
        assert!(checked_name("이름\n").is_ok());
        assert!(checked_name("a\u{7}b").is_err());
    }

    fn agent_tab() -> serde_json::Value {
        json!({ "kind": "local", "targetId": "default-shell", "label": "pwsh", "folder": "/home/me/work",
            "agent": { "program": "claude", "session": "0b6c1f2e-8d3a-4c5b-9e7f-1a2b3c4d5e6f", "mode": "accept-edits" } })
    }
    fn format_two() -> serde_json::Value {
        json!({
            "v": 2,
            "root": { "type": "group", "active": 0, "tabs": [agent_tab(),
                { "kind": "chat", "place": { "kind": "local" }, "label": "이 PC", "folder": "/tmp", "program": "claude", "history": "h1" }] },
            "focused": 0,
            "tunnels": [],
            "folders": [],
            "windows": [{ "tab": { "kind": "saved", "profileId": "p1", "label": "prod", "agent": { "program": "codex", "channel": true } },
                "bounds": { "x": 10.0, "y": 20.0, "width": 900.0, "height": 600.0 } }]
        })
    }

    #[test]
    fn format_two_keeps_agents_chats_and_windows_and_format_one_still_reads() {
        let (_dir, store) = store();
        let data = parse(format_two()).unwrap();
        let entry = store.save_named_workspace(None, "에이전트", &data).unwrap();
        assert_eq!(store.named_workspace(&entry.id).unwrap().data, data);
        assert_eq!(serde_json::to_value(&data).unwrap(), format_two());
        // A format 1 row from before reads unchanged.
        let old = store
            .save_named_workspace(None, "예전", &parse(sample()).unwrap())
            .unwrap();
        assert_eq!(store.named_workspace(&old.id).unwrap().data.v, 1);
        // Everything can sit in windows, leaving the main window's one group empty.
        let only_windows = {
            let mut v = format_two();
            v["root"] = json!({ "type": "group", "active": 0, "tabs": [] });
            v
        };
        assert!(parse(only_windows.clone()).is_ok());
        let bad = [
            // Format 1 has none of the new parts.
            {
                let mut v = format_two();
                v["v"] = json!(1);
                v
            },
            {
                let mut v = sample();
                v["root"]["children"][1]["tabs"][0]["history"] = json!("h");
                v
            },
            // No command line, unknown program or a session that is not a UUID.
            {
                let mut v = format_two();
                v["root"]["tabs"][0]["agent"]["command"] = json!("claude");
                v
            },
            {
                let mut v = format_two();
                v["root"]["tabs"][0]["agent"]["program"] = json!("bash");
                v
            },
            {
                let mut v = format_two();
                v["root"]["tabs"][0]["agent"]["session"] = json!("x; rm -rf /");
                v
            },
            {
                let mut v = format_two();
                v["root"]["tabs"][0]["agent"]["mode"] = json!("--yolo");
                v
            },
            // The channel is a choice, never a token.
            {
                let mut v = format_two();
                v["root"]["tabs"][0]["agent"]["channel"] = json!("0123456789abcdef");
                v
            },
            // A window holds a saved connection, with a size that is a size.
            {
                let mut v = format_two();
                v["windows"][0]["tab"] = agent_tab();
                v
            },
            {
                let mut v = format_two();
                v["windows"][0]["bounds"]["width"] = json!(0.0);
                v
            },
            // An empty main window needs a window to hold the tabs.
            {
                let mut v = only_windows.clone();
                v["windows"] = json!([]);
                v
            },
            // Only the root group may be empty.
            {
                let mut v = sample();
                v["v"] = json!(2);
                v["root"]["children"][0]["tabs"] = json!([]);
                v
            },
        ];
        for value in bad {
            assert_eq!(parse(value.clone()).unwrap_err(), INVALID.text(), "{value}");
        }
    }

    #[test]
    fn names_are_unique_and_ids_must_exist() {
        let (_dir, store) = store();
        let data = parse(sample()).unwrap();
        let a = store.save_named_workspace(None, "a", &data).unwrap();
        let b = store.save_named_workspace(None, "b", &data).unwrap();
        assert!(
            store
                .save_named_workspace(None, "a", &data)
                .unwrap_err()
                .contains("같은 이름")
        );
        assert!(
            store
                .save_named_workspace(Some(&b.id), "a", &data)
                .unwrap_err()
                .contains("같은 이름")
        );
        assert_eq!(
            store
                .save_named_workspace(Some(&a.id), "a", &data)
                .unwrap()
                .id,
            a.id
        );
        let renamed = store.save_named_workspace(Some(&a.id), "c", &data).unwrap();
        assert_eq!(renamed.name, "c");
        assert!(
            store
                .save_named_workspace(Some("missing"), "d", &data)
                .is_err()
        );
        store.delete_named_workspace(&b.id).unwrap();
        store.delete_named_workspace(&b.id).unwrap();
        assert_eq!(store.named_workspaces().unwrap().len(), 1);
    }

    #[test]
    fn at_most_fifty() {
        let (_dir, store) = store();
        let data = parse(sample()).unwrap();
        for i in 0..50 {
            store
                .save_named_workspace(None, &format!("w{i}"), &data)
                .unwrap();
        }
        assert!(
            store
                .save_named_workspace(None, "w50", &data)
                .unwrap_err()
                .contains("50")
        );
    }

    #[test]
    fn a_damaged_row_is_an_error_but_can_be_listed_and_deleted() {
        let (_dir, store) = store();
        let entry = store
            .save_named_workspace(None, "망가짐", &parse(sample()).unwrap())
            .unwrap();
        for broken in [
            "{",
            "{\"v\":1}",
            &with(|v| v["root"]["children"][0]["active"] = json!(9)).to_string(),
        ] {
            store
                .0
                .lock()
                .unwrap()
                .execute("UPDATE named_workspaces SET data=?", [broken])
                .unwrap();
            let error = store.named_workspace(&entry.id).unwrap_err();
            assert!(error.contains("'망가짐'의 데이터가 손상"), "{error}");
        }
        store
            .0
            .lock()
            .unwrap()
            .execute(
                "UPDATE named_workspaces SET data=?",
                [with(|v| v["v"] = json!(3)).to_string()],
            )
            .unwrap();
        assert!(
            store
                .named_workspace(&entry.id)
                .unwrap_err()
                .contains("더 새로운 버전")
        );
        assert_eq!(store.named_workspaces().unwrap().len(), 1);
        store.delete_named_workspace(&entry.id).unwrap();
        assert!(store.named_workspaces().unwrap().is_empty());
    }

    #[test]
    fn the_table_arrives_without_a_new_schema_version() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let before = version(&Store::open(&path).unwrap());
        let db = Connection::open(&path).unwrap();
        db.execute_batch("DROP TABLE named_workspaces").unwrap();
        drop(db);
        // A database from before this table gets it and keeps its schema version.
        let store = Store::open(&path).unwrap();
        assert_eq!(version(&store), before);
        store
            .save_named_workspace(None, "a", &parse(sample()).unwrap())
            .unwrap();
        drop(store);
        // Saving a workspace leaves the version alone too: only other tables' changes raise it.
        let db = Connection::open(&path).unwrap();
        let v: i64 = db
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, before);
        drop(db);
        assert_eq!(
            Store::open(&path)
                .unwrap()
                .named_workspaces()
                .unwrap()
                .len(),
            1
        );
    }
}
