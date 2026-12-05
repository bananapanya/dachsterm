//! A file's history (GV.4): the commits that changed one file, newest first, following it across
//! renames. Read-only, through `git_run` like the graph, so the three kinds of tab run the same
//! commands. Which name the file had in each commit is worked out by the window from the renames
//! listed here.
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    git_diff::{Change, DiffFile, change, check_path, text},
    git_graph::{log_command, parse_head},
    git_run::{GitHost, NO_GIT, args, git_run},
    git_status::{StopReason, first_line},
    remote_exec::{Failure, Limits, Output},
    source::Source,
    storage::Result,
};
use serde::Serialize;
use std::time::Duration;

/// The most commits one history shows.
pub const MAX_HISTORY: usize = 200;
/// `--follow` diffs every commit it walks, which takes a while in a long history.
const TIMEOUT: Duration = Duration::from_secs(15);
const MAX_LOG_OUTPUT: usize = 4 * 1024 * 1024;
const MAX_START_OUTPUT: usize = 64 * 1024;
const FORMAT: &str = "--format=tformat:%H%x00%P%x00%an%x00%at%x00%s%x00";
const FIELDS: usize = 5;

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileCommit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    /// Seconds since the epoch.
    pub time: i64,
    pub subject: String,
    /// The file as this commit changed it: one entry, a rename with its old name, or none for a
    /// merge Git shows without a diff.
    pub files: Vec<DiffFile>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileLog {
    #[serde(rename_all = "camelCase")]
    Log {
        /// The repository's top folder, as Git prints it.
        root: String,
        /// The file relative to `root`, the name it has now.
        path: String,
        commits: Vec<FileCommit>,
        /// Older commits exist past `MAX_HISTORY`.
        has_more: bool,
    },
    NotRepo {
        detail: String,
    },
    NoGit {
        detail: String,
    },
    Stopped {
        reason: StopReason,
    },
}

fn limits(max_output: usize) -> Limits {
    Limits {
        timeout: TIMEOUT,
        max_output,
    }
}

/// The top folder, where `folder` is under it, and whether HEAD has a commit. The last one exits 1
/// without a message before the first commit, after the two others printed.
fn start_commands() -> [Vec<String>; 3] {
    [
        args(["rev-parse", "--show-toplevel"]),
        args(["rev-parse", "--show-prefix"]),
        args(["rev-parse", "--verify", "-q", "HEAD^{commit}"]),
    ]
}

/// Diff settings that would change the names printed are pinned, and only this one file is
/// followed from HEAD. `-z` keeps every name as it is, Korean ones included.
fn history_command(path: &str) -> Vec<String> {
    let mut command = args(["-c", "diff.relative=false", "-c", "core.quotePath=false"]);
    command.extend(log_command());
    command.extend(args([
        "--follow",
        "--find-renames",
        "--name-status",
        "-z",
        "--no-ext-diff",
        FORMAT,
    ]));
    // One more than shown says whether older commits exist.
    command.push(format!("--max-count={}", MAX_HISTORY + 1));
    command.extend(args(["HEAD", "--"]));
    command.push(path.to_string());
    command
}

/// `root\n`, NUL, `prefix\n`, as `start_commands` prints them.
fn parse_start(stdout: &[u8]) -> Option<(String, String)> {
    let mut parts = stdout.split(|b| *b == 0);
    let root = std::str::from_utf8(parts.next()?)
        .ok()?
        .trim_end()
        .to_string();
    let prefix = std::str::from_utf8(parts.next()?)
        .ok()?
        .trim_end()
        .to_string();
    (!root.is_empty()).then_some((root, prefix))
}

/// `M`, `A`, `D`, `T`, or `R`/`C` with a score. A commit hash is never this short.
fn is_status(field: &[u8]) -> bool {
    matches!(
        field.first(),
        Some(b'A' | b'C' | b'D' | b'M' | b'R' | b'T' | b'U')
    ) && field.len() <= 4
        && field[1..].iter().all(u8::is_ascii_digit)
}

/// Each commit's fields, then the empty field `tformat` ends it with under `-z`, then its
/// name-status entries, the first one after a newline.
pub(crate) fn parse_history(stdout: &[u8]) -> Option<(Vec<FileCommit>, bool)> {
    let fields: Vec<&[u8]> = stdout.split(|b| *b == 0).collect();
    let mut commits = Vec::new();
    let mut at = 0;
    while at < fields.len() {
        if fields[at].trim_ascii().is_empty() {
            at += 1;
            continue;
        }
        let record = fields.get(at..at + FIELDS)?;
        let head = parse_head(record)?;
        let subject = String::from_utf8_lossy(record[4]).into_owned();
        at += FIELDS;
        if fields.get(at).is_some_and(|field| field.is_empty()) {
            at += 1;
        }
        let mut files = Vec::new();
        while let Some(field) = fields.get(at) {
            let status = field.trim_ascii_start();
            if !is_status(status) {
                break;
            }
            let found = change(status)?;
            let two = matches!(found, Change::Renamed | Change::Copied);
            let old = if two {
                Some(*fields.get(at + 1)?)
            } else {
                None
            };
            let path = fields.get(at + 1 + usize::from(two))?;
            at += 2 + usize::from(two);
            let (path, mut readable) = text(path);
            let old_path = old.map(|old| {
                let (old, ok) = text(old);
                readable &= ok;
                old
            });
            files.push(DiffFile {
                path,
                old_path,
                change: found,
                added: None,
                removed: None,
                binary: false,
                readable,
            });
        }
        commits.push(FileCommit {
            hash: head.hash,
            parents: head.parents,
            author: head.author,
            time: head.time,
            subject,
            files,
        });
    }
    let has_more = commits.len() > MAX_HISTORY;
    commits.truncate(MAX_HISTORY);
    Some((commits, has_more))
}

fn unavailable(host: &GitHost, output: &Output) -> FileLog {
    if output.exit == Some(NO_GIT) {
        return FileLog::NoGit {
            detail: host.no_git_text().into(),
        };
    }
    FileLog::NotRepo {
        detail: first_line(&output.stderr),
    }
}

async fn read_history(
    host: &GitHost,
    folder: &str,
    path: &str,
) -> std::result::Result<FileLog, Failure> {
    let start = git_run(host, folder, &start_commands(), limits(MAX_START_OUTPUT)).await?;
    let started = parse_start(&start.stdout);
    let Some((root, prefix)) = started.filter(|_| matches!(start.exit, Some(0 | 1))) else {
        return Ok(unavailable(host, &start));
    };
    let named = format!("{prefix}{path}");
    if start.exit == Some(1) {
        // Before the first commit nothing has a history yet.
        return Ok(FileLog::Log {
            root,
            path: named,
            commits: Vec::new(),
            has_more: false,
        });
    }
    let output = git_run(
        host,
        folder,
        &[history_command(path)],
        limits(MAX_LOG_OUTPUT),
    )
    .await?;
    if output.exit != Some(0) {
        return Ok(unavailable(host, &output));
    }
    let (commits, has_more) = parse_history(&output.stdout)
        .ok_or_else(|| Failure::Other(Msg::NATIVE_GIT_GRAPH_UNABLE_TO_READ_GIT_HISTORY.into()))?;
    Ok(FileLog::Log {
        root,
        path: named,
        commits,
        has_more,
    })
}

/// The history of `path`, which is relative to `folder`: the repository's top folder or the one
/// the file is in.
pub async fn history(host: &GitHost, folder: &str, path: &str) -> Result<FileLog> {
    check_path(path)?;
    match read_history(host, folder, path).await {
        Ok(log) => Ok(log),
        Err(Failure::TimedOut) => Ok(FileLog::Stopped {
            reason: StopReason::Timeout,
        }),
        Err(Failure::TooLarge) => Ok(FileLog::Stopped {
            reason: StopReason::TooLarge,
        }),
        Err(Failure::Other(message)) => Err(message),
    }
}

#[tauri::command]
pub async fn git_file_log(
    state: tauri::State<'_, AppState>,
    source: Source,
    folder: String,
    path: String,
) -> Result<FileLog> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    history(&host, &folder, &path).await
}

#[cfg(test)]
mod tests;
