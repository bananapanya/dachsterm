//! What one machine has: running sessions, their files and sizes. Built either by reading the files
//! directly (`fs`) or from the output of the shell scripts (`protocol`).

use crate::session_file::{self, SessionFile};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileStat {
    pub path: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundSubagent {
    pub id: String,
    pub meta: Option<Vec<u8>>,
    pub transcript: Option<FileStat>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundSession {
    pub file: SessionFile,
    pub transcript: Option<FileStat>,
    pub subagents: Vec<FoundSubagent>,
    /// The JSON a status line script left for this session.
    pub statusline: Option<Vec<u8>>,
}

/// A status line copy, possibly of a session that has ended: the last usage numbers it saw.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecentStatusline {
    pub session: String,
    /// When the file was last written, milliseconds since the epoch.
    pub modified: i64,
    pub bytes: Vec<u8>,
}

/// A Codex session whose process holds its writer lock, and its rollout.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundCodex {
    pub id: String,
    pub rollout: FileStat,
    /// The thread's name in the session index, when it has one.
    pub name: Option<String>,
    /// The process holding the lock, where the script could tell it.
    pub pid: Option<u32>,
}

/// How many of the newest status line copies are read for the last known usage.
pub const RECENT_STATUSLINES: usize = 4;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Discovery {
    /// Only sessions whose process is still running.
    pub sessions: Vec<FoundSession>,
    /// Session files that could not be read; shown as a count, never dropped silently.
    pub unreadable: u32,
    /// The newest status line copies, newest first, whether their session runs or not.
    pub recent: Vec<RecentStatusline>,
    /// Running Codex sessions.
    pub codex: Vec<FoundCodex>,
    /// What the sessions' processes use, where the machine has `/proc`.
    pub processes: Option<crate::processes::ProcStats>,
}

impl Discovery {
    pub(crate) fn add_session_file(&mut self, bytes: &[u8]) -> Option<&mut FoundSession> {
        match session_file::parse(bytes) {
            Ok(file) => {
                self.sessions.push(FoundSession {
                    file,
                    transcript: None,
                    subagents: Vec::new(),
                    statusline: None,
                });
                self.sessions.last_mut()
            }
            Err(_) => {
                self.unreadable += 1;
                None
            }
        }
    }

    pub(crate) fn session_mut(&mut self, id: &str) -> Option<&mut FoundSession> {
        self.sessions
            .iter_mut()
            .rev()
            .find(|s| s.file.session_id == id)
    }
}

impl FoundSession {
    pub(crate) fn subagent_mut(&mut self, id: &str) -> &mut FoundSubagent {
        if let Some(index) = self.subagents.iter().position(|s| s.id == id) {
            return &mut self.subagents[index];
        }
        self.subagents.push(FoundSubagent {
            id: id.to_owned(),
            meta: None,
            transcript: None,
        });
        self.subagents.last_mut().expect("just pushed")
    }
}

/// `agent-<id>.jsonl` or `agent-<id>.meta.json` → `<id>`.
pub fn subagent_id(path: &str) -> Option<&str> {
    let name = path.rsplit(['/', '\\']).next()?;
    let id = name.strip_prefix("agent-")?;
    let id = id
        .strip_suffix(".meta.json")
        .or_else(|| id.strip_suffix(".jsonl"))?;
    session_file::valid_session_id(id).then_some(id)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadRequest {
    pub path: String,
    pub offset: u64,
    pub max: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chunk {
    pub path: String,
    pub offset: u64,
    /// The file's size when it was read; smaller than `offset` means it was rewritten.
    pub size: u64,
    pub bytes: Vec<u8>,
}
