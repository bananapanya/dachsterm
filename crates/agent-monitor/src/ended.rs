//! Sessions that have ended: a machine's newest transcripts whose process no longer runs, to
//! continue one of them. Only the start of each file is read, for the folder, the branch and the
//! first request; the conversation after it is never parsed. A transcript only grows, so its start
//! is read once and kept while the file stays among the newest.

use crate::session_file::clip;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

/// Ended sessions shown per machine.
pub const ENDED_MAX: usize = 20;
/// Only transcripts written within this many days.
pub const ENDED_DAYS: u32 = 7;
pub const ENDED_MS: i64 = ENDED_DAYS as i64 * 86_400_000;
/// Files listed per machine: more than are shown, as running sessions among the newest drop out.
pub const ENDED_LISTED: usize = ENDED_MAX + 12;
/// The start of a transcript that is read. The first request is within a few KiB in practice; a
/// request longer than this (a pasted file) leaves the row without it.
pub const HEAD_MAX: u64 = 64 * 1024;

/// The program whose session it is: what continues it (`claude --resume <ID>`,
/// `codex resume <ID>`), and what reads its files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Program {
    Claude,
    Codex,
}

/// A transcript among a machine's newest, as the reader found it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundEnded {
    pub program: Program,
    pub path: String,
    /// Last written, milliseconds since the epoch.
    pub modified: i64,
    /// The file's first bytes, at most [`HEAD_MAX`]. None when the caller said it knows them.
    pub head: Option<Vec<u8>>,
    /// The folder a shell script took from the start of the file, and whether it exists. None where
    /// the caller checks the folder itself (this PC on Windows).
    pub folder: Option<(String, bool)>,
    /// A Codex thread's name in its session index.
    pub name: Option<String>,
}

impl FoundEnded {
    pub fn new(program: Program, path: String, modified: i64, head: Option<Vec<u8>>) -> Self {
        FoundEnded {
            program,
            path,
            modified,
            head,
            folder: None,
            name: None,
        }
    }

    /// The session the file is of, by its name.
    pub fn session(&self) -> Option<&str> {
        match self.program {
            Program::Claude => session_of(&self.path),
            Program::Codex => crate::codex::session_of(&self.path),
        }
    }
}

/// What the start of a transcript says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub cwd: String,
    pub git_branch: Option<String>,
    pub first_prompt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EndedView {
    /// `<machine>/<sessionId>`, the same as a running session's key.
    pub key: String,
    pub machine: String,
    pub program: Program,
    pub session_id: String,
    pub cwd: String,
    pub git_branch: Option<String>,
    pub first_prompt: Option<String>,
    pub modified: i64,
    /// False when the folder is gone; null when it could not be checked.
    pub folder_exists: Option<bool>,
}

/// `<dir>/<id>.jsonl` → `<id>`. Claude Code names transcripts by the session's UUID, and only a
/// UUID is typed into a shell to continue one.
pub fn session_of(path: &str) -> Option<&str> {
    let name = path.rsplit(['/', '\\']).next()?;
    let id = name.strip_suffix(".jsonl")?;
    is_uuid(id).then_some(id)
}

/// `8-4-4-4-12` hexadecimal digits.
pub(crate) fn is_uuid(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// Reads complete lines only: the last piece of a cut head, or of a line being written, is left
/// out. None when no line names the folder: the file is damaged or holds no conversation yet.
pub fn parse_head(bytes: &[u8]) -> Option<Head> {
    let mut cwd = None;
    let mut git_branch = None;
    let mut first_prompt = None;
    let mut lines = bytes.split(|&b| b == b'\n').peekable();
    while let Some(line) = lines.next() {
        if lines.peek().is_none() {
            break;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        let text = |key: &str| {
            value
                .get(key)
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        };
        cwd = cwd.or_else(|| text("cwd"));
        git_branch = git_branch.or_else(|| text("gitBranch"));
        if first_prompt.is_none() {
            first_prompt = prompt(&value);
        }
        if cwd.is_some() && first_prompt.is_some() {
            break;
        }
    }
    Some(Head {
        cwd: cwd?,
        git_branch,
        first_prompt,
    })
}

/// The start of a Codex rollout: its `session_meta` names the folder.
fn codex_head(bytes: &[u8]) -> Option<Head> {
    let (meta, first_prompt) = crate::codex::parse_head(bytes)?;
    Some(Head {
        cwd: meta.cwd?,
        git_branch: meta.git_branch,
        first_prompt,
    })
}

/// What the user asked in a `user` record; commands and hook output come back as tagged text.
fn prompt(value: &Value) -> Option<String> {
    if value.get("type").and_then(Value::as_str) != Some("user") {
        return None;
    }
    let flag = |key: &str| value.get(key).and_then(Value::as_bool).unwrap_or(false);
    if flag("isMeta") || flag("isCompactSummary") {
        return None;
    }
    let content = value.pointer("/message/content")?;
    let text = content.as_str().or_else(|| {
        content
            .as_array()?
            .iter()
            .find(|block| block.get("type").and_then(Value::as_str) == Some("text"))?
            .get("text")?
            .as_str()
    })?;
    let text = text.trim();
    (!text.is_empty() && !text.starts_with('<')).then(|| clip(text, 120))
}

/// One machine's ended sessions between reads: the starts already read, by path.
#[derive(Debug, Default)]
pub struct EndedReader {
    heads: HashMap<String, Option<Head>>,
}

impl EndedReader {
    /// Paths whose start is known, so a script need not send it again.
    pub fn known(&self) -> Vec<String> {
        self.heads.keys().cloned().collect()
    }

    /// The ended sessions to show, newest first. `live` are the session IDs running on the machine
    /// in the same read; `exists` checks a folder where the reader did not.
    pub fn views(
        &mut self,
        machine: &str,
        mut found: Vec<FoundEnded>,
        live: &[&str],
        now: i64,
        exists: impl Fn(&str) -> Option<bool>,
    ) -> Vec<EndedView> {
        found.sort_by_key(|f| std::cmp::Reverse(f.modified));
        self.heads
            .retain(|path, _| found.iter().any(|f| &f.path == path));
        let mut views = Vec::new();
        for file in found {
            if views.len() == ENDED_MAX {
                break;
            }
            let Some(id) = file.session() else {
                continue;
            };
            if live.contains(&id) || now - file.modified > ENDED_MS {
                continue;
            }
            if let Some(bytes) = &file.head {
                let head = match file.program {
                    Program::Claude => parse_head(bytes),
                    Program::Codex => codex_head(bytes),
                };
                self.heads.insert(file.path.clone(), head);
            }
            let Some(Some(head)) = self.heads.get(&file.path) else {
                continue;
            };
            let folder_exists = match &file.folder {
                Some((dir, there)) if *dir == head.cwd => Some(*there),
                Some(_) => None,
                None => exists(&head.cwd),
            };
            views.push(EndedView {
                key: format!("{machine}/{id}"),
                machine: machine.to_owned(),
                program: file.program,
                session_id: id.to_owned(),
                cwd: head.cwd.clone(),
                git_branch: head.git_branch.clone(),
                // A Codex thread's name says what it is about, as a first request does.
                first_prompt: file.name.clone().or_else(|| head.first_prompt.clone()),
                modified: file.modified,
                folder_exists,
            });
        }
        views
    }
}

#[cfg(test)]
mod tests;
