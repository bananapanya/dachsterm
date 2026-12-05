//! Messages between agents, as Claude Code's own records tell them. The sender's transcript holds
//! its `SendMessage` call (`{to, message, summary}`, or with `recipient`, `recipient_kind` and
//! `type` beside them); the receiver's a `queue-operation` record that queues the message for its
//! next turn, its text wrapped in `<cross-session-message from="…">` (another session on the same
//! machine) or `<agent-message from="<agent ID>">` (an agent of its team). Other queued text, such
//! as `<task-notification>`, is not a message between agents.
//!
//! Only who, when and a one-line summary are kept. The text itself is hashed, so that the two
//! records of one message, the sender's and the receiver's, are shown once, and then dropped.

use crate::session_file::clip;
use crate::view::SessionView;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

/// Each transcript keeps this many of its latest messages, and each session shows this many.
pub const MESSAGES_KEPT: usize = 30;
pub const SUMMARY_MAX: usize = 200;
/// The sender's and the receiver's records of one message are written this close together.
const SAME_MESSAGE_MS: i64 = 120_000;

/// How a record names the other side of a message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Address {
    /// A subagent's ID, as in `agent-<id>.jsonl`.
    Agent(String),
    /// A session's name, as its session file gives it.
    Name(String),
    /// A session's messaging socket (`messagingSocketPath`), without the `uds:` its peers add.
    Socket(String),
    /// Whatever else a record names; it is shown as it is.
    Unknown(String),
}

/// One message as one transcript recorded it, sent or received.
#[derive(Debug, Clone, PartialEq)]
pub struct Note {
    pub at: i64,
    /// The transcript's own agent sent it; otherwise the agent received it.
    pub sent: bool,
    pub peer: Address,
    /// The name the receiver's record gives the sender (`from-name`).
    pub peer_name: Option<String>,
    /// The sender's session ID the receiver's record gives (`from-session`).
    pub peer_session: Option<String>,
    pub summary: String,
    /// A hash of the message's text, which is not kept.
    pub digest: u64,
}

/// A `SendMessage` call's input.
pub fn sent(input: &Value, at: i64) -> Option<Note> {
    let text = |key: &str| {
        input
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let to = text("to").or_else(|| text("recipient"))?;
    let body = text("message").or_else(|| text("content")).unwrap_or("");
    let peer = match input.get("recipient_kind").and_then(Value::as_str) {
        Some("agent") => Address::Agent(to.to_owned()),
        Some("name") => Address::Name(to.to_owned()),
        Some("session") => Address::Socket(socket(to).to_owned()),
        _ if to.starts_with("uds:") => Address::Socket(socket(to).to_owned()),
        _ => Address::Unknown(to.to_owned()),
    };
    Some(Note {
        at,
        sent: true,
        peer,
        peer_name: None,
        peer_session: None,
        summary: clip(text("summary").unwrap_or(body), SUMMARY_MAX),
        digest: digest(body),
    })
}

/// A queued text, when it is a message from another session or agent.
pub fn received(content: &str, at: i64) -> Option<Note> {
    let content = content.trim_start();
    let tag = ["cross-session-message", "agent-message"]
        .into_iter()
        .find(|tag| {
            content
                .strip_prefix('<')
                .and_then(|rest| rest.strip_prefix(tag))
                .is_some_and(|rest| rest.starts_with([' ', '>']))
        })?;
    let end = content.find('>')?;
    let header = &content[..end];
    let rest = &content[end + 1..];
    let body = rest
        .rfind(&format!("</{tag}>"))
        .map_or(rest, |close| &rest[..close])
        .trim();
    let from = attribute(header, "from").unwrap_or_default();
    let peer_name = attribute(header, "from-name").filter(|n| !n.is_empty());
    let peer = if tag == "agent-message" {
        Address::Agent(from)
    } else if let Some(path) = from.strip_prefix("uds:") {
        Address::Socket(path.to_owned())
    } else {
        Address::Unknown(if from.is_empty() {
            peer_name.clone().unwrap_or_default()
        } else {
            from
        })
    };
    Some(Note {
        at,
        sent: false,
        peer,
        peer_name,
        peer_session: attribute(header, "from-session")
            .map(|s| s.strip_prefix("local_").unwrap_or(&s).to_owned()),
        summary: clip(body, SUMMARY_MAX),
        digest: digest(body),
    })
}

fn socket(to: &str) -> &str {
    to.strip_prefix("uds:").unwrap_or(to)
}

/// `name="value"` in a tag's header.
fn attribute(header: &str, name: &str) -> Option<String> {
    let key = format!(" {name}=\"");
    let start = header.find(&key)? + key.len();
    let value = &header[start..start + header[start..].find('"')?];
    Some(
        value
            .replace("&quot;", "\"")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&"),
    )
}

/// FNV-1a: the same text gives the same number on every machine and every run.
fn digest(text: &str) -> u64 {
    text.trim()
        .bytes()
        .fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
        })
}

/// One side of a message as the screen shows it. `session` is the key of a running session the
/// side was matched to, and `agent` one of its subagents; otherwise only the name the record gave.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Party {
    pub session: Option<String>,
    pub agent: Option<String>,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageView {
    /// The same for both of the message's records and across polls.
    pub id: String,
    pub at: i64,
    pub from: Party,
    pub to: Party,
    pub summary: String,
}

/// A running session of the machine, for matching the names records give.
#[derive(Debug, Clone, Default)]
pub struct Entry {
    pub key: String,
    pub session_id: String,
    /// The name the monitor shows.
    pub name: String,
    /// The name in its session file, which `SendMessage` sends to.
    pub file_name: Option<String>,
    pub socket: Option<String>,
    /// Its subagents: ID and the name to show.
    pub agents: Vec<(String, String)>,
}

/// A note and whose transcript held it: a session's (by key), or one of its subagents'.
#[derive(Debug, Clone)]
pub struct Owned {
    pub session: String,
    pub agent: Option<String>,
    pub note: Note,
}

/// Matches every note of a machine's sessions to the sessions and subagents, shows each message
/// once, and gives each session the latest of those it sent or received.
pub fn attach(views: &mut [SessionView], entries: &[Entry], notes: &[Owned]) {
    let messages = resolve(entries, notes);
    for view in views {
        let mine: Vec<&MessageView> = messages
            .iter()
            .filter(|m| {
                m.from.session.as_deref() == Some(&view.key)
                    || m.to.session.as_deref() == Some(&view.key)
            })
            .collect();
        let skip = mine.len().saturating_sub(MESSAGES_KEPT);
        view.messages = mine.into_iter().skip(skip).cloned().collect();
    }
}

struct Draft {
    at: i64,
    from: Party,
    to: Party,
    summary: String,
    digest: u64,
    sent: bool,
}

/// The machine's messages, oldest first, each once.
pub fn resolve(entries: &[Entry], notes: &[Owned]) -> Vec<MessageView> {
    let mut drafts: Vec<Draft> = notes
        .iter()
        .map(|owned| {
            let own = owner(entries, owned);
            let peer = party(entries, &owned.session, &owned.note);
            let (from, to) = if owned.note.sent {
                (own, peer)
            } else {
                (peer, own)
            };
            Draft {
                at: owned.note.at,
                from,
                to,
                summary: owned.note.summary.clone(),
                digest: owned.note.digest,
                sent: owned.note.sent,
            }
        })
        .collect();
    drafts.sort_by_key(|d| (d.at, !d.sent));
    // A received record is dropped when the sender's record of it is there: the sender's has the
    // summary it wrote. Sides that one record could not match are taken from the other.
    let mut paired = vec![false; drafts.len()];
    let mut keep = vec![true; drafts.len()];
    for r in 0..drafts.len() {
        if drafts[r].sent {
            continue;
        }
        let found = (0..drafts.len()).find(|&s| {
            let (sent, got) = (&drafts[s], &drafts[r]);
            sent.sent
                && !paired[s]
                && sent.digest == got.digest
                && (sent.at - got.at).abs() <= SAME_MESSAGE_MS
                && same_side(&sent.to, &got.to)
                && same_side(&sent.from, &got.from)
        });
        if let Some(s) = found {
            paired[s] = true;
            keep[r] = false;
            if drafts[s].to.session.is_none() {
                drafts[s].to = drafts[r].to.clone();
            }
        }
    }
    let mut seen: HashMap<u64, usize> = HashMap::new();
    drafts
        .into_iter()
        .zip(keep)
        .filter(|(_, keep)| *keep)
        .map(|(d, _)| {
            let n = seen.entry(d.digest).or_default();
            let id = format!("{:016x}-{n}", d.digest);
            *n += 1;
            MessageView {
                id,
                at: d.at,
                from: d.from,
                to: d.to,
                summary: d.summary,
            }
        })
        .collect()
}

/// Two records' sides agree unless both were matched, to different sessions.
fn same_side(a: &Party, b: &Party) -> bool {
    match (&a.session, &b.session) {
        (Some(x), Some(y)) => x == y,
        _ => true,
    }
}

fn owner(entries: &[Entry], owned: &Owned) -> Party {
    let entry = entries.iter().find(|e| e.key == owned.session);
    match (&owned.agent, entry) {
        (Some(id), Some(entry)) => agent_party(entry, id).unwrap_or_else(|| Party {
            session: Some(entry.key.clone()),
            agent: Some(id.clone()),
            name: id.clone(),
        }),
        (None, Some(entry)) => session_party(entry),
        (agent, None) => Party {
            session: Some(owned.session.clone()),
            agent: agent.clone(),
            name: agent.clone().unwrap_or_else(|| owned.session.clone()),
        },
    }
}

fn session_party(entry: &Entry) -> Party {
    Party {
        session: Some(entry.key.clone()),
        agent: None,
        name: entry.name.clone(),
    }
}

fn agent_party(entry: &Entry, id: &str) -> Option<Party> {
    let (_, name) = entry.agents.iter().find(|(known, _)| known == id)?;
    Some(Party {
        session: Some(entry.key.clone()),
        agent: Some(id.to_owned()),
        name: name.clone(),
    })
}

/// The other side of a note: a subagent first in the owner's own session, a session by its
/// socket, its name or its ID; else the name as the record gives it.
fn party(entries: &[Entry], owner: &str, note: &Note) -> Party {
    let by_agent = |id: &str| {
        let own = entries.iter().filter(|e| e.key == owner);
        let others = entries.iter().filter(|e| e.key != owner);
        own.chain(others).find_map(|e| agent_party(e, id))
    };
    let by_name = |name: &str| {
        entries
            .iter()
            .find(|e| e.file_name.as_deref() == Some(name))
            .or_else(|| entries.iter().find(|e| e.name == name))
            .map(session_party)
    };
    let by_socket = |path: &str| {
        entries
            .iter()
            .find(|e| e.socket.as_deref() == Some(path))
            .map(session_party)
    };
    let by_id = |id: &str| {
        entries
            .iter()
            .find(|e| e.session_id == id)
            .map(session_party)
    };
    let found = match &note.peer {
        Address::Agent(id) => by_agent(id),
        Address::Name(name) => by_name(name),
        Address::Socket(path) => by_socket(path),
        Address::Unknown(text) => by_agent(text)
            .or_else(|| by_name(text))
            .or_else(|| by_socket(text)),
    }
    .or_else(|| note.peer_session.as_deref().and_then(by_id))
    .or_else(|| note.peer_name.as_deref().and_then(by_name));
    found.unwrap_or_else(|| Party {
        session: None,
        agent: None,
        name: note.peer_name.clone().unwrap_or_else(|| shown(&note.peer)),
    })
}

/// An address no running session or subagent answers to, as a short name: a socket by its last part.
fn shown(address: &Address) -> String {
    let text = match address {
        Address::Agent(t) | Address::Name(t) | Address::Unknown(t) => t.as_str(),
        Address::Socket(path) => path.rsplit(['\\', '/']).next().unwrap_or(path),
    };
    clip(text, 60)
}

#[cfg(test)]
mod tests;
