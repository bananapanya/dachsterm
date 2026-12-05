//! The Git view's worktree group (AW.6): each worktree of a repository with its uncommitted
//! changes and how far it is from the viewed HEAD, and what deleting one would run into. Read
//! through `git_read` when the view has an event, like the rest of the view. Nothing here changes a
//! repository except `break_links`, which `git_apply` calls right before it removes a worktree.
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    git_diff::checked,
    git_graph::check_hash,
    git_run::{GitHost, args, git_read},
    git_status::{MAX_ENTRIES, windows_root},
    remote_exec::{Failure, Limits},
    source::Source,
    storage::Result,
};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_OUTPUT: usize = 2 * 1024 * 1024;
/// More than anyone keeps. Worktrees after these are listed without their state.
pub const MAX_STATES: usize = 32;
/// The most links a check returns by name; the count covers all of them.
const MAX_LINKS_SHOWN: usize = 100;
/// The most folder entries a link search looks at before it gives up and refuses to delete.
const MAX_SCANNED: usize = 2_000_000;
const NO_COMMIT: &str = "0000000000000000000000000000000000000000";

/// Git for Windows follows a directory junction while it removes a worktree, and deletes the
/// files of the folder the junction points to (Git 2.51.2, measured). So on this PC's Windows the
/// links are removed first. Git elsewhere removes a symbolic link without following it.
pub(crate) const BREAKS_LINKS: bool = cfg!(windows);

/// One record of `worktree list --porcelain`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Entry {
    pub path: String,
    /// The first record is the main worktree, which Git never removes.
    pub main: bool,
    pub head: Option<String>,
    /// Short name, or `None` when detached or bare.
    pub branch: Option<String>,
    pub bare: bool,
    pub locked: bool,
    /// Its folder is gone.
    pub prunable: bool,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeState {
    pub path: String,
    pub branch: Option<String>,
    pub main: bool,
    /// The worktree the view is showing.
    pub current: bool,
    pub locked: bool,
    pub prunable: bool,
    /// Uncommitted changes, tracked and untracked; `None` when not read.
    pub changes: Option<u32>,
    /// Commits it has that the viewed HEAD lacks, and the other way round.
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeList {
    pub worktrees: Vec<WorktreeState>,
}

/// What deleting a linked worktree would run into, asked when its dialog opens.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeCheck {
    /// `None` when they could not be read, which the dialog treats as a reason to stop.
    pub changes: Option<u32>,
    /// Folder links inside it, relative and with `/`, that would be removed first. Empty where
    /// Git does not follow them.
    pub links: Vec<String>,
    pub link_count: u32,
    /// Why the links could not all be found. Deleting is refused then.
    pub link_error: Option<String>,
}

fn limits() -> Limits {
    Limits {
        timeout: TIMEOUT,
        max_output: MAX_OUTPUT,
    }
}

fn absolute(path: &str) -> bool {
    path.starts_with('/') || windows_root(path)
}

/// `worktree list --porcelain`: records apart by an empty line, each starting with `worktree`.
pub(crate) fn parse_entries(listing: &[u8]) -> Vec<Entry> {
    let text = String::from_utf8_lossy(listing).replace("\r\n", "\n");
    let mut entries = Vec::new();
    let records = text.split("\n\n").filter(|r| r.contains("worktree "));
    for (index, record) in records.enumerate() {
        let mut lines = record.lines();
        let Some(path) = lines.find_map(|l| l.strip_prefix("worktree ")) else {
            continue;
        };
        // A lossy path is not the real one, so nothing can be done with it.
        if !absolute(path) || path.contains('\u{fffd}') {
            continue;
        }
        let mut entry = Entry {
            path: path.to_string(),
            main: index == 0,
            head: None,
            branch: None,
            bare: false,
            locked: false,
            prunable: false,
        };
        for line in lines {
            let (key, value) = line.split_once(' ').unwrap_or((line, ""));
            match key {
                "HEAD" if value != NO_COMMIT && check_hash(value).is_ok() => {
                    entry.head = Some(value.to_string());
                }
                "branch" => {
                    let short = value.strip_prefix("refs/heads/").unwrap_or(value);
                    entry.branch = Some(short.to_string());
                }
                "bare" => entry.bare = true,
                "locked" => entry.locked = true,
                "prunable" => entry.prunable = true,
                _ => {}
            }
        }
        entries.push(entry);
    }
    entries
}

/// `status --porcelain -z`: one record per change, and a rename or copy has its old name next.
pub(crate) fn count_changes(status: &[u8]) -> u32 {
    let mut fields = status.split(|b| *b == 0).filter(|f| !f.is_empty());
    let mut count = 0u32;
    while let Some(record) = fields.next() {
        if matches!(record.first(), Some(b'R' | b'C')) {
            fields.next();
        }
        count += 1;
        if count as usize >= MAX_ENTRIES {
            break;
        }
    }
    count
}

/// `rev-list --left-right --count A...B`: commits only in A, a tab, commits only in B.
fn parse_counts(text: &[u8]) -> Option<(u32, u32)> {
    let text = std::str::from_utf8(text).ok()?;
    let (left, right) = text.trim().split_once('\t')?;
    Some((left.parse().ok()?, right.parse().ok()?))
}

fn status_command() -> Vec<String> {
    args(["status", "--porcelain", "-z", "--untracked-files=normal"])
}

/// The repository's top folder as Git prints it, and its worktrees.
pub(crate) async fn entries(host: &GitHost, root: &str) -> Result<(String, Vec<Entry>)> {
    let commands = [
        args(["rev-parse", "--show-toplevel"]),
        args(["worktree", "list", "--porcelain"]),
    ];
    let output = git_read(host, root, &commands, limits()).await?;
    let stdout = checked(output, Msg::NATIVE_GIT_WORKTREES_WORKTREE_LIST.text())?;
    let mut parts = stdout.splitn(2, |b| *b == 0);
    let top = String::from_utf8_lossy(parts.next().unwrap_or_default());
    let top = top
        .lines()
        .next()
        .unwrap_or_default()
        .trim_end_matches('\r');
    Ok((
        top.to_string(),
        parse_entries(parts.next().unwrap_or_default()),
    ))
}

/// The linked worktree at `path`, as `worktree list` spells it. Not the main one, nor the one the
/// view is in: neither may be removed from here.
pub(crate) async fn linked(host: &GitHost, root: &str, path: &str) -> Result<Entry> {
    let (top, list) = entries(host, root).await?;
    if path == top {
        return Err(Msg::NATIVE_GIT_WORKTREES_CURRENT_WORKTREE.into());
    }
    list.into_iter()
        .find(|entry| entry.path == path && !entry.main && !entry.bare)
        .ok_or_else(|| Msg::NATIVE_GIT_WORKTREES_NOT_A_WORKTREE.into())
}

/// The uncommitted changes in a worktree, untracked files included and ignored ones not.
pub(crate) async fn changes(host: &GitHost, path: &str) -> std::result::Result<u32, Failure> {
    let output = git_read(host, path, &[status_command()], limits()).await?;
    if output.exit != Some(0) {
        return Err(Failure::Other(
            Msg::NATIVE_GIT_WORKTREES_STATUS_UNKNOWN.into(),
        ));
    }
    Ok(count_changes(&output.stdout))
}

/// Ahead and behind first, since the status that follows has NUL bytes of its own.
async fn state(host: &GitHost, entry: Entry, base: Option<&str>, top: &str) -> WorktreeState {
    let mut state = WorktreeState {
        current: entry.path == top,
        path: entry.path,
        branch: entry.branch,
        main: entry.main,
        locked: entry.locked,
        prunable: entry.prunable,
        changes: None,
        ahead: None,
        behind: None,
    };
    if entry.bare || entry.prunable {
        return state;
    }
    let counted = match (base, entry.head.as_deref()) {
        (Some(base), Some(head)) if base == head => {
            (state.ahead, state.behind) = (Some(0), Some(0));
            None
        }
        (Some(base), Some(head)) => Some(vec![
            "rev-list".into(),
            "--left-right".into(),
            "--count".into(),
            format!("{base}...{head}"),
            "--".into(),
        ]),
        _ => None,
    };
    let mut commands: Vec<Vec<String>> = counted.into_iter().collect();
    let has_counts = !commands.is_empty();
    commands.push(status_command());
    let Ok(output) = git_read(host, &state.path, &commands, limits()).await else {
        return state;
    };
    if output.exit != Some(0) {
        return state;
    }
    let mut status: &[u8] = &output.stdout;
    if has_counts {
        let mut parts = output.stdout.splitn(2, |b| *b == 0);
        if let Some((behind, ahead)) = parts.next().and_then(parse_counts) {
            (state.ahead, state.behind) = (Some(ahead), Some(behind));
        }
        status = parts.next().unwrap_or_default();
    }
    state.changes = Some(count_changes(status));
    state
}

/// Every worktree, and each one's state when there is more than one: a single worktree is not
/// shown, so its state is not asked.
pub async fn list(host: &GitHost, root: &str) -> Result<WorktreeList> {
    let (top, entries) = entries(host, root).await?;
    let base = entries
        .iter()
        .find(|entry| entry.path == top)
        .and_then(|entry| entry.head.clone());
    let many = entries.len() > 1;
    let mut worktrees = Vec::new();
    for (index, entry) in entries.into_iter().enumerate() {
        if many && index < MAX_STATES {
            worktrees.push(state(host, entry, base.as_deref(), &top).await);
        } else {
            let current = entry.path == top;
            worktrees.push(WorktreeState {
                current,
                path: entry.path,
                branch: entry.branch,
                main: entry.main,
                locked: entry.locked,
                prunable: entry.prunable,
                changes: None,
                ahead: None,
                behind: None,
            });
        }
    }
    Ok(WorktreeList { worktrees })
}

#[cfg(windows)]
fn directory_link(kind: &std::fs::FileType) -> bool {
    use std::os::windows::fs::FileTypeExt;
    // Junctions too: Rust reads every name-surrogate reparse point as a link.
    kind.is_symlink_dir()
}

#[cfg(not(windows))]
fn directory_link(kind: &std::fs::FileType) -> bool {
    kind.is_symlink()
}

fn read_error(path: &Path, e: &dyn std::fmt::Display) -> String {
    Msg::NATIVE_GIT_WORKTREES_CANNOT_READ.format(&[("path", &path.display()), ("e", e)])
}

/// The folder links inside `root`, without going into any of them. An error past `MAX_SCANNED`
/// entries or at a folder that cannot be read, since a link left unfound is the one that would cost
/// files.
pub(crate) fn directory_links(root: &Path) -> std::result::Result<Vec<PathBuf>, String> {
    let own = std::fs::symlink_metadata(root).map_err(|e| read_error(root, &e))?;
    if directory_link(&own.file_type()) {
        return Err(Msg::NATIVE_GIT_WORKTREES_FOLDER_IS_LINK.into());
    }
    let mut links = Vec::new();
    let mut folders = vec![root.to_path_buf()];
    let mut seen = 0usize;
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(&folder).map_err(|e| read_error(&folder, &e))? {
            let entry = entry.map_err(|e| read_error(&folder, &e))?;
            seen += 1;
            if seen > MAX_SCANNED {
                return Err(Msg::NATIVE_GIT_WORKTREES_TOO_MANY_FILES.into());
            }
            // The entry's own type, as the folder lists it: a link is not followed.
            let kind = entry
                .file_type()
                .map_err(|e| read_error(&entry.path(), &e))?;
            if directory_link(&kind) {
                links.push(entry.path());
            } else if kind.is_dir() {
                folders.push(entry.path());
            }
        }
    }
    links.sort();
    Ok(links)
}

/// A link's place in the worktree as the dialog shows it.
pub(crate) fn shown_link(root: &Path, link: &Path) -> String {
    let relative = link.strip_prefix(root).unwrap_or(link);
    relative.to_string_lossy().replace('\\', "/")
}

/// Removes each folder link inside `root`, the link only and never what it points to, and gives
/// the ones removed. Stops at the first that cannot be removed, which then must stop the delete.
pub(crate) fn break_links(root: &Path) -> std::result::Result<Vec<String>, String> {
    let links = directory_links(root)?;
    let mut removed = Vec::new();
    for link in links {
        let shown = shown_link(root, &link);
        // `RemoveDirectoryW` removes a junction or directory symbolic link itself.
        std::fs::remove_dir(&link).map_err(|e| {
            Msg::NATIVE_GIT_WORKTREES_CANNOT_UNLINK.format(&[("path", &shown), ("e", &e)])
        })?;
        if std::fs::symlink_metadata(&link).is_ok() {
            let still = Msg::NATIVE_GIT_WORKTREES_FOLDER_IS_LINK.text();
            return Err(
                Msg::NATIVE_GIT_WORKTREES_CANNOT_UNLINK.format(&[("path", &shown), ("e", &still)])
            );
        }
        removed.push(shown);
    }
    Ok(removed)
}

pub async fn check(host: &GitHost, root: &str, path: &str) -> Result<WorktreeCheck> {
    linked(host, root, path).await?;
    let changes = changes(host, path).await.ok();
    let mut check = WorktreeCheck {
        changes,
        links: Vec::new(),
        link_count: 0,
        link_error: None,
    };
    if BREAKS_LINKS && matches!(host, GitHost::Native(_)) {
        let folder = PathBuf::from(path);
        let found = tokio::task::spawn_blocking(move || {
            directory_links(&folder).map(|links| {
                let shown: Vec<String> = links.iter().map(|l| shown_link(&folder, l)).collect();
                shown
            })
        })
        .await
        .map_err(|e| e.to_string())?;
        match found {
            Ok(links) => {
                check.link_count = u32::try_from(links.len()).unwrap_or(u32::MAX);
                check.links = links.into_iter().take(MAX_LINKS_SHOWN).collect();
            }
            Err(error) => check.link_error = Some(error),
        }
    }
    Ok(check)
}

#[tauri::command]
pub async fn git_worktree_list(
    state: tauri::State<'_, AppState>,
    source: Source,
    root: String,
) -> Result<WorktreeList> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    list(&host, &root).await
}

#[tauri::command]
pub async fn git_worktree_check(
    state: tauri::State<'_, AppState>,
    source: Source,
    root: String,
    path: String,
) -> Result<WorktreeCheck> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    check(&host, &root, &path).await
}

#[cfg(test)]
pub(crate) mod tests;
