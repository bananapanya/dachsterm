//! What one session changed, for the review tab's session scope (AW.5). The monitor keeps only a
//! session's last edits and reads only the end of a transcript, so this reads the session's files
//! again when the user asks.
//!
//! - Claude Code: the paths its file editing tools were given, in the session's transcript and its
//!   subagents' transcripts. Only the paths are kept; what the tools wrote is parsed and dropped.
//! - Codex changes files through its shell tool, so its records cannot say which. The commit its
//!   first record names (`session_meta.git.commit_hash`) is where the session started instead.

use crate::codex::parse_head;
use crate::ended::{HEAD_MAX, Program, is_uuid};
use crate::protocol::{frames, sh_quote};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// The most paths one session's scope holds. A session past this shows as partly known.
pub const EDITED_MAX: usize = 500;
/// The tools that write the file their input names.
const EDIT_TOOLS: [&str; 4] = ["Edit", "Write", "MultiEdit", "NotebookEdit"];
/// A longer path is not one a tool was given in earnest.
const PATH_MAX: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SessionChanges {
    /// The files a Claude Code session edited, as the tools were given them. `partial`: the
    /// transcript was read only in part, or the session edited more than [`EDITED_MAX`] files.
    Files { paths: Vec<String>, partial: bool },
    /// The commit a Codex session started at, or None when its record names none.
    Commit { hash: Option<String> },
}

/// Gathers edited paths from transcript lines, each path once, in the order first seen.
#[derive(Debug, Default)]
pub struct EditCollector {
    paths: Vec<String>,
    seen: HashSet<String>,
    partial: bool,
}

impl EditCollector {
    pub fn record(&mut self, line: &[u8]) {
        // Most lines are not tool calls; only those are parsed.
        if !contains(line, b"\"tool_use\"") {
            return;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        if value.get("type").and_then(Value::as_str) != Some("assistant") {
            return;
        }
        let Some(blocks) = value.pointer("/message/content").and_then(Value::as_array) else {
            return;
        };
        for block in blocks {
            if block.get("type").and_then(Value::as_str) != Some("tool_use") {
                continue;
            }
            let name = block.get("name").and_then(Value::as_str).unwrap_or("");
            if !EDIT_TOOLS.contains(&name) {
                continue;
            }
            let key = if name == "NotebookEdit" {
                "notebook_path"
            } else {
                "file_path"
            };
            let Some(path) = block
                .pointer(&format!("/input/{key}"))
                .and_then(Value::as_str)
            else {
                continue;
            };
            self.add(path);
        }
    }

    fn add(&mut self, path: &str) {
        if path.trim().is_empty() || path.len() > PATH_MAX || path.chars().any(char::is_control) {
            return;
        }
        if self.seen.contains(path) {
            return;
        }
        if self.paths.len() >= EDITED_MAX {
            self.partial = true;
            return;
        }
        self.seen.insert(path.to_owned());
        self.paths.push(path.to_owned());
    }

    /// Some of the session's records were not read.
    pub fn mark_partial(&mut self) {
        self.partial = true;
    }

    /// The lines of `bytes`. When they start partway through a file, the first one is the tail of
    /// a line and is passed over.
    pub fn feed(&mut self, bytes: &[u8], from_start: bool) {
        let mut lines = bytes.split(|&b| b == b'\n');
        if !from_start {
            lines.next();
        }
        for line in lines {
            self.record(line.strip_suffix(b"\r").unwrap_or(line));
        }
    }

    pub fn finish(self) -> SessionChanges {
        SessionChanges::Files {
            paths: self.paths,
            partial: self.partial,
        }
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// A commit hash as Git writes it: 40 lower-case hex digits.
pub fn valid_commit(hash: &str) -> bool {
    hash.len() == 40 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The commit the start of a Codex rollout names.
pub fn rollout_commit(head: &[u8]) -> Option<String> {
    let (meta, _) = parse_head(head)?;
    meta.commit
        .map(|hash| hash.to_ascii_lowercase())
        .filter(|hash| valid_commit(hash))
}

/// A Claude Code session's transcript, then its subagents' transcripts.
fn claude_files(claude: &Path, id: &str) -> Vec<PathBuf> {
    let projects: Vec<PathBuf> = fs::read_dir(claude.join("projects"))
        .map(|dirs| dirs.flatten().map(|d| d.path()).collect())
        .unwrap_or_default();
    let mut files: Vec<PathBuf> = projects
        .iter()
        .map(|dir| dir.join(format!("{id}.jsonl")))
        .filter(|path| path.is_file())
        .collect();
    if files.is_empty() {
        return files;
    }
    for dir in &projects {
        let Ok(entries) = fs::read_dir(dir.join(id).join("subagents")) else {
            continue;
        };
        let mut agents: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("agent-") && n.ends_with(".jsonl"))
            })
            .collect();
        agents.sort();
        files.extend(agents);
    }
    files
}

/// Reads at most `left` bytes from the end of the file into the collector; returns how many.
fn read_tail(path: &Path, left: u64, collector: &mut EditCollector) -> u64 {
    let Ok(mut file) = fs::File::open(path) else {
        collector.mark_partial();
        return 0;
    };
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = size.saturating_sub(left);
    if start > 0 {
        collector.mark_partial();
        if file.seek(SeekFrom::Start(start)).is_err() {
            return 0;
        }
    }
    let mut reader = BufReader::new(file.take(size - start));
    let mut line = Vec::new();
    let mut first = start > 0;
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => {
                collector.mark_partial();
                break;
            }
        }
        if std::mem::take(&mut first) {
            continue;
        }
        let text = line.strip_suffix(b"\n").unwrap_or(&line);
        collector.record(text.strip_suffix(b"\r").unwrap_or(text));
    }
    size - start
}

/// This PC's files read in place. None when the session's records are not found. `budget` is the
/// most bytes read from all of the session's transcripts together, newest first in each.
pub fn local_changes(
    claude: &Path,
    codex: &Path,
    program: Program,
    id: &str,
    budget: u64,
) -> Option<SessionChanges> {
    if !is_uuid(id) {
        return None;
    }
    match program {
        Program::Codex => {
            let (path, _) = crate::fs::codex_rollout(codex, id)?;
            let mut head = Vec::new();
            fs::File::open(path)
                .ok()?
                .take(HEAD_MAX)
                .read_to_end(&mut head)
                .ok()?;
            Some(SessionChanges::Commit {
                hash: rollout_commit(&head),
            })
        }
        Program::Claude => {
            let files = claude_files(claude, id);
            if files.is_empty() {
                return None;
            }
            let mut collector = EditCollector::default();
            let mut left = budget;
            for path in files {
                if left == 0 {
                    collector.mark_partial();
                    break;
                }
                left -= read_tail(&path, left, &mut collector);
            }
            Some(collector.finish())
        }
    }
}

/// Per transcript `@@T <room>` with the lines that call a file editing tool, at most `room + 1`
/// bytes of the newest; more than `room` means older ones were cut. `@@P` says the budget ran out
/// before every transcript was read. `grep` keeps the conversation itself on the machine; only
/// the lines of edits travel, and of them only the paths are kept.
const CLAUDE: &str = r#"LC_ALL=C; export LC_ALL
H="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
e() { printf '\n@@%s\n' "$N"; }
P='"name": *"(Edit|Write|MultiEdit|NotebookEdit)"'
for t in "$H"/projects/*/"$S".jsonl "$H"/projects/*/"$S"/subagents/agent-*.jsonl; do
  [ -f "$t" ] || continue
  if [ "$R" -le 0 ]; then printf '@@P\n'; e; break; fi
  x=$(grep -E "$P" "$t" 2>/dev/null | tail -c $((R + 1)); printf .)
  x=${x%.}
  printf '@@T %s\n%s' "$R" "$x"; e
  R=$((R - ${#x}))
done
"#;

/// `@@G` with the start of the session's rollout.
const CODEX: &str = r#"C="${CODEX_HOME:-$HOME/.codex}"
e() { printf '\n@@%s\n' "$N"; }
for t in "$C"/sessions/*/*/*/rollout-*-"$S".jsonl; do
  [ -f "$t" ] || continue
  printf '@@G\n'; head -c "$B" "$t" 2>/dev/null; e
  break
done
"#;

/// The script that reads a session's changes through `sh`. `budget` is the most bytes of edit
/// lines it sends back. None for an ID that is not a session's.
pub fn changes_script(nonce: &str, program: Program, id: &str, budget: u64) -> Option<String> {
    if !is_uuid(id) || nonce.len() < 8 || !nonce.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let head = format!("N={nonce}\nS={}\n", sh_quote(id));
    Some(match program {
        Program::Claude => format!("{head}R={budget}\n{CLAUDE}"),
        Program::Codex => format!("{head}B={HEAD_MAX}\n{CODEX}"),
    })
}

/// What [`changes_script`] printed. None when the session's records were not found.
pub fn parse_changes(
    output: &[u8],
    nonce: &str,
    program: Program,
) -> Result<Option<SessionChanges>, String> {
    let frames = frames(output, nonce)?;
    if program == Program::Codex {
        return Ok(frames
            .iter()
            .find(|f| f.tag == "G")
            .map(|f| SessionChanges::Commit {
                hash: rollout_commit(f.body),
            }));
    }
    let mut collector = EditCollector::default();
    let mut found = false;
    for frame in frames {
        match frame.tag {
            "T" => {
                found = true;
                let room: usize = frame.args.trim().parse().map_err(|_| "bad room")?;
                let cut = frame.body.len() > room;
                if cut {
                    collector.mark_partial();
                }
                collector.feed(frame.body, !cut);
            }
            "P" => collector.mark_partial(),
            _ => {}
        }
    }
    Ok(found.then(|| collector.finish()))
}

#[cfg(test)]
mod tests;
