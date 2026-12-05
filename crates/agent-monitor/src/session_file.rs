//! `~/.claude/sessions/<pid>.json`: one file per running Claude Code process.

use serde::{Deserialize, Serialize};

/// What the process itself reports. Older versions (2.1.37) write no status at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Busy,
    Idle,
    Waiting,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionFile {
    pub pid: u32,
    pub session_id: String,
    pub cwd: Option<String>,
    pub started_at: Option<i64>,
    pub entrypoint: Option<String>,
    pub name: Option<String>,
    /// Claude Code made `name` from the folder (`nameSource: derived`); the user did not give it.
    pub name_derived: bool,
    pub status: Option<Status>,
    pub waiting_for: Option<String>,
    pub status_since: Option<i64>,
    pub version: Option<String>,
    /// Windows: the process creation time as a FILETIME, to tell a reused PID apart.
    pub proc_start: Option<u64>,
    /// Where other sessions on the machine send it messages (`\\.\pipe\LOCAL\cc-msg-…` on Windows).
    pub messaging_socket: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Raw {
    pid: u32,
    session_id: String,
    cwd: Option<String>,
    started_at: Option<i64>,
    entrypoint: Option<String>,
    name: Option<String>,
    name_source: Option<String>,
    status: Option<String>,
    waiting_for: Option<String>,
    status_updated_at: Option<i64>,
    version: Option<String>,
    proc_start: Option<String>,
    messaging_socket_path: Option<String>,
}

impl SessionFile {
    /// Whether the process now holding `pid` started well after this session did: the session's
    /// own process has ended and the system gave its ID to a later one. A minute allows for the
    /// gap between starting the process and writing the file.
    pub fn taken_over(&self, process_started_ms: i64) -> bool {
        self.started_at
            .is_some_and(|started| process_started_ms > started + 60_000)
    }
}

/// Session IDs end up in file names the scripts look for, so only UUID-like text is accepted.
pub fn valid_session_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub fn parse(bytes: &[u8]) -> Result<SessionFile, String> {
    let raw: Raw = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
    if !valid_session_id(&raw.session_id) {
        return Err("invalid sessionId".into());
    }
    let status = match raw.status.as_deref() {
        Some("busy") => Some(Status::Busy),
        Some("idle") => Some(Status::Idle),
        Some("waiting") => Some(Status::Waiting),
        _ => None,
    };
    Ok(SessionFile {
        pid: raw.pid,
        session_id: raw.session_id,
        cwd: raw.cwd.filter(|cwd| !cwd.is_empty()),
        started_at: raw.started_at,
        entrypoint: raw.entrypoint,
        name: raw.name.filter(|name| !name.trim().is_empty()),
        name_derived: raw.name_source.as_deref() == Some("derived"),
        status,
        waiting_for: raw
            .waiting_for
            .filter(|text| !text.is_empty())
            .map(|text| clip(&text, 120)),
        status_since: raw.status_updated_at,
        version: raw.version,
        proc_start: raw.proc_start.and_then(|text| text.parse().ok()),
        messaging_socket: raw.messaging_socket_path.filter(|path| !path.is_empty()),
    })
}

/// The first line of `text`, at most `max` characters, with an ellipsis when cut.
pub fn clip(text: &str, max: usize) -> String {
    let line = text.trim().lines().next().unwrap_or("").trim();
    let mut out: String = line.chars().take(max).collect();
    if line.chars().count() > max || text.trim().lines().nth(1).is_some() {
        out.push('…');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_current_and_old_formats() {
        let now = br#"{"pid":10972,"sessionId":"fb0e2867-9915-431a-aeb5-a90b8b6c1192","cwd":"e:\\Work","startedAt":1,"procStart":"134407725525863355","status":"waiting","waitingFor":"dialog open","statusUpdatedAt":5,"version":"2.1.335"}"#;
        let file = parse(now).unwrap();
        assert_eq!(file.status, Some(Status::Waiting));
        assert_eq!(file.waiting_for.as_deref(), Some("dialog open"));
        assert_eq!(file.proc_start, Some(134407725525863355));
        assert_eq!(file.messaging_socket, None);
        let peer =
            br#"{"pid":1,"sessionId":"s","messagingSocketPath":"\\\\.\\pipe\\LOCAL\\cc-msg-ab"}"#;
        assert_eq!(
            parse(peer).unwrap().messaging_socket.as_deref(),
            Some(r"\\.\pipe\LOCAL\cc-msg-ab")
        );
        assert_eq!(file.cwd.as_deref(), Some("e:\\Work"));
        let old = br#"{"pid":1053194,"sessionId":"e0bf025d-00d3-4f96-8a16-93c3711e7841","cwd":"/home/u/w","startedAt":1775296117345,"kind":"interactive","entrypoint":"claude-vscode"}"#;
        let file = parse(old).unwrap();
        assert_eq!(file.status, None);
        assert_eq!(file.proc_start, None);
    }

    #[test]
    fn tells_a_process_id_taken_over_by_a_later_process() {
        let file = parse(br#"{"pid":7,"sessionId":"s","startedAt":100000}"#).unwrap();
        assert!(!file.taken_over(99_000));
        assert!(!file.taken_over(160_000));
        assert!(file.taken_over(160_001));
        let unknown = parse(br#"{"pid":7,"sessionId":"s"}"#).unwrap();
        assert!(!unknown.taken_over(i64::MAX));
    }

    #[test]
    fn refuses_ids_that_could_reach_other_paths() {
        assert!(parse(br#"{"pid":1,"sessionId":"../x"}"#).is_err());
        assert!(parse(br#"{"pid":1,"sessionId":"a b"}"#).is_err());
        assert!(parse(b"not json").is_err());
    }

    #[test]
    fn clips_to_one_line() {
        assert_eq!(clip("  hello\nworld", 10), "hello…");
        assert_eq!(clip("abcdef", 3), "abc…");
        assert_eq!(clip("abc", 3), "abc");
    }
}
