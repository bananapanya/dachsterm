//! The Git view's changes to a repository (GE.9): stage, commit, discard, branch, stash and tag,
//! their management (GV.5, `manage`), merge, rebase and the graph's commit actions (GV.6,
//! `integrate`) and taking a side of a conflict (GV.8, `conflict`). Each runs through `git_run` with its safe settings, and
//! paths are read literally after `--`.
//! Fetch, pull and push have no command here: the window types them in the tab's terminal, where
//! password and host key questions can be answered and the key and credential cards work.
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    git_run::{GitHost, NO_GIT, args, git_run},
    git_status::{MAX_ENTRIES, first_line},
    remote_exec::{Failure, Limits, Output, quote},
    source::Source,
    storage::Result,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub use crate::git_status::progress::Operation;
pub use conflict::ResolveSide;
pub use integrate::SequenceStep;

/// A commit runs the repository's hooks, which can take a while.
const TIMEOUT: Duration = Duration::from_secs(120);
const IDENTITY_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_OUTPUT: usize = 8 * 1024 * 1024;
const MAX_PATH: usize = 4096;
const MAX_NAME: usize = 255;
/// Below the 32K of a Windows command line, which also carries the WSL script as one argument.
const MAX_TEXT: usize = 16 * 1024;
const MAX_SHOWN: usize = 300;
const MAGIC_PATHSPECS: &str = "--no-literal-pathspecs";

#[derive(Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GitAction {
    /// `None` is the whole repository.
    Stage {
        paths: Option<Vec<String>>,
    },
    /// `None` is the whole repository.
    Unstage {
        paths: Option<Vec<String>>,
    },
    /// An empty message with `amend` keeps the commit's message.
    Commit {
        message: String,
        amend: bool,
    },
    /// Tracked files go back to the index, and `untracked` ones are deleted.
    Discard {
        paths: Vec<String>,
        untracked: Vec<String>,
    },
    BranchCreate {
        name: String,
    },
    Checkout {
        branch: String,
    },
    /// A new branch that follows `remote` (`origin/name`), switched to. Naming the remote keeps
    /// Git from guessing between two remotes that have the name.
    BranchTrack {
        name: String,
        remote: String,
    },
    #[serde(rename_all = "camelCase")]
    StashPush {
        message: String,
        include_untracked: bool,
    },
    StashPop,
    /// An empty message makes a lightweight tag.
    Tag {
        name: String,
        message: String,
    },
    /// `-d`, or `-D` with `force`, which also deletes commits no other branch has. Not the current
    /// branch's: Git refuses that itself.
    BranchDelete {
        name: String,
        force: bool,
    },
    BranchRename {
        from: String,
        to: String,
    },
    /// `reset --soft HEAD~1`, when HEAD is still the commit the window showed.
    UndoCommit {
        head: String,
    },
    /// `stash apply`, or `stash pop` with `pop`. `hash` is what the list showed at `index`: a list
    /// that changed since is not acted on.
    StashApply {
        index: u32,
        hash: String,
        pop: bool,
    },
    StashDrop {
        index: u32,
        hash: String,
    },
    /// Only these files. An untracked one needs `include_untracked`.
    #[serde(rename_all = "camelCase")]
    StashPaths {
        paths: Vec<String>,
        include_untracked: bool,
    },
    TagDelete {
        name: String,
    },
    /// One line added to the root `.gitignore`. Not a Git command: see `manage::ignore_add`.
    IgnoreAdd {
        pattern: String,
    },
    /// AW.6. With `create`, a new branch `branch` from HEAD; otherwise the existing `branch`.
    WorktreeAdd {
        path: String,
        branch: String,
        create: bool,
    },
    /// Without `--force`. `path` is as `worktree list` spells it.
    WorktreeRemove {
        path: String,
    },
    /// GV.1: chosen lines of one file's diff. See `lines`.
    Lines(lines::LineChoice),
    /// GV.6. `name` is a full branch ref, merged into the current branch while HEAD is `head`.
    Merge {
        name: String,
        head: String,
    },
    /// The current branch replayed onto the full branch ref `onto`. Never interactive.
    Rebase {
        onto: String,
        head: String,
    },
    CherryPick {
        commit: String,
        head: String,
    },
    /// An empty message keeps Git's own.
    Revert {
        commit: String,
        head: String,
        message: String,
    },
    /// A detached HEAD at `commit`.
    CheckoutCommit {
        commit: String,
    },
    /// A new branch at `commit`, switched to with `checkout`.
    BranchAt {
        name: String,
        commit: String,
        checkout: bool,
    },
    /// Continue, skip or abort what stopped part way. A message on a continue commits with it
    /// instead of Git's own; a rebase keeps each commit's.
    Sequence {
        operation: Operation,
        step: SequenceStep,
        message: String,
    },
    /// GV.8. An unresolved file taken from one side, or marked resolved as it is; `check` stops
    /// when conflict markers are left in it.
    Resolve {
        path: String,
        side: ResolveSide,
        check: bool,
    },
    /// GV.7. The URL is checked by `remote::check_url` first.
    RemoteAdd {
        name: String,
        url: String,
    },
    RemoteRename {
        from: String,
        to: String,
    },
    /// The fetch URL, which push also uses unless the remote has a push URL of its own.
    RemoteSetUrl {
        name: String,
        url: String,
    },
    RemoteRemove {
        name: String,
    },
    /// `git init` in a folder that is not a repository yet.
    Init,
}

/// What stopped an action, so the window can say what to do without reading Git's words.
#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum FailReason {
    /// A commit failed and Git has no author name or email to use.
    Identity,
    NoGit,
    Timeout,
    TooLarge,
    /// A branch delete without force failed and the branch is not merged into HEAD, so `-D`
    /// is the choice left.
    NotMerged,
    /// The stash entry or HEAD the window showed is no longer there.
    Changed,
    /// The new worktree's path is already taken.
    Exists,
    /// The worktree has uncommitted changes, untracked files included.
    Dirty,
    /// A folder link inside the worktree could not be removed, so it was not deleted.
    Links,
    /// Git sees a binary file, so it has no lines to choose.
    Binary,
    /// A filter (such as Git LFS) applies to the file, so Git's lines are not the tab's.
    Filtered,
    /// Writing the chosen lines back would change the line endings of the whole file.
    LineEndings,
    /// Not one plain file: a copy, a submodule, or a rename Git does not pair.
    Unsupported,
    /// None of the chosen lines is a change.
    NoLines,
    /// Changes not committed yet are in the way, as Git or a check before it found.
    Uncommitted,
    /// A continue while files are still unresolved.
    Conflicts,
    /// Conflict markers are still in the file being marked resolved.
    Markers,
    Git,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GitApplyResult {
    /// `commands` is what ran, for the view's output area.
    Done { commands: Vec<String> },
    /// `detail` is Git's first line of error.
    Failed {
        commands: Vec<String>,
        reason: FailReason,
        detail: String,
    },
    /// Git stopped part way and left `operation` in progress, usually for `conflicts` files.
    Paused {
        commands: Vec<String>,
        operation: Operation,
        conflicts: u32,
        detail: String,
    },
}

fn check_paths(paths: &[String]) -> Result<()> {
    if paths.is_empty() || paths.len() > MAX_ENTRIES {
        return Err(Msg::NATIVE_GIT_APPLY_GIT_FILE_LIST_IS_INVALID.into());
    }
    let bad = |path: &String| {
        path.is_empty()
            || path.len() > MAX_PATH
            || path.contains('\0')
            || path.starts_with('/')
            || path.split('/').any(|part| part == "..")
    };
    if paths.iter().any(bad) {
        return Err(Msg::NATIVE_GIT_APPLY_PATH_IS_NOT_WITHIN_THE.into());
    }
    Ok(())
}

/// Git checks a name fully and says what is wrong. This only keeps a name from being read as an
/// option or from breaking the line it is shown on.
fn check_name(name: &str) -> Result<()> {
    if name.is_empty()
        || name.len() > MAX_NAME
        || name.starts_with('-')
        || name.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into());
    }
    Ok(())
}

fn check_text(text: &str, what: &str) -> Result<()> {
    if text.len() > MAX_TEXT || text.contains('\0') {
        return Err(Msg::NATIVE_GIT_APPLY_THE_VALUE_IS_TOO_LONG.format(&[("what", &what)]));
    }
    Ok(())
}

/// For a command without paths. `git_run` reads every pathspec literally, and child processes get
/// that too: `stash --include-untracked` runs `git clean ... :/`, which would then clean nothing,
/// and a commit hook's own `:(exclude)` patterns would stop matching.
fn without_paths<const N: usize>(parts: [&str; N]) -> Vec<String> {
    let mut command = vec![MAGIC_PATHSPECS.to_string()];
    command.extend(args(parts));
    command
}

/// `base -- paths...`, as several commands when the list would not fit on one command line.
fn with_paths(base: &[String], paths: &[String]) -> Vec<Vec<String>> {
    let start = || {
        let mut command = base.to_vec();
        command.push("--".into());
        command
    };
    let mut commands = Vec::new();
    let mut command = start();
    let mut size = 0;
    for path in paths {
        let cost = quote(path).len() + 1;
        if size > 0 && size + cost > MAX_TEXT {
            commands.push(std::mem::replace(&mut command, start()));
            size = 0;
        }
        command.push(path.clone());
        size += cost;
    }
    commands.push(command);
    commands
}

fn stage(paths: Option<&[String]>) -> Result<Vec<Vec<String>>> {
    let Some(paths) = paths else {
        return Ok(vec![args(["add", "-A"])]);
    };
    check_paths(paths)?;
    Ok(with_paths(&args(["add", "-A"]), paths))
}

/// `reset`, since `restore --staged` needs a first commit and Git 2.23.
fn unstage(paths: Option<&[String]>) -> Result<Vec<Vec<String>>> {
    let Some(paths) = paths else {
        return Ok(vec![args(["reset", "-q"])]);
    };
    check_paths(paths)?;
    Ok(with_paths(&args(["reset", "-q"]), paths))
}

fn commit(message: &str, amend: bool) -> Result<Vec<Vec<String>>> {
    check_text(message, Msg::NATIVE_GIT_APPLY_COMMIT_MESSAGE.text())?;
    let mut command = without_paths(["commit", "-q"]);
    if amend {
        command.push("--amend".into());
    }
    if !message.trim().is_empty() {
        command.extend(["-m".to_string(), message.to_string()]);
    } else if amend {
        command.push("--no-edit".into());
    } else {
        return Err(Msg::NATIVE_GIT_APPLY_ENTER_COMMIT_MESSAGE.into());
    }
    Ok(vec![command])
}

/// Tracked files first, so a failure there leaves every untracked file in place. `clean` deletes
/// only what Git itself considers untracked, unlike deleting the listed paths.
fn discard(paths: &[String], untracked: &[String]) -> Result<Vec<Vec<String>>> {
    let mut commands = Vec::new();
    if !paths.is_empty() {
        check_paths(paths)?;
        commands.extend(with_paths(&args(["checkout", "-q"]), paths));
    }
    if !untracked.is_empty() {
        check_paths(untracked)?;
        commands.extend(with_paths(&args(["clean", "-f", "-q"]), untracked));
    }
    if commands.is_empty() {
        return Err(Msg::NATIVE_GIT_APPLY_GIT_FILE_LIST_IS_INVALID.into());
    }
    Ok(commands)
}

fn stash_push(message: &str, include_untracked: bool) -> Result<Vec<Vec<String>>> {
    check_text(message, Msg::NATIVE_GIT_APPLY_STASH_DESCRIPTION.text())?;
    let mut command = without_paths(["stash", "push", "-q"]);
    if include_untracked {
        command.push("--include-untracked".into());
    }
    if !message.trim().is_empty() {
        command.extend(["-m".to_string(), message.to_string()]);
    }
    Ok(vec![command])
}

fn tag(name: &str, message: &str) -> Result<Vec<Vec<String>>> {
    check_name(name)?;
    check_text(message, Msg::NATIVE_GIT_APPLY_TAG_DESCRIPTION.text())?;
    let mut command = args(["tag"]);
    if !message.trim().is_empty() {
        command.extend(["-a".to_string(), "-m".to_string(), message.to_string()]);
    }
    command.push(name.to_string());
    Ok(vec![command])
}

/// The arguments after `git` of each command to run, in order.
fn plan(action: &GitAction) -> Result<Vec<Vec<String>>> {
    match action {
        GitAction::Stage { paths } => stage(paths.as_deref()),
        GitAction::Unstage { paths } => unstage(paths.as_deref()),
        GitAction::Commit { message, amend } => commit(message, *amend),
        GitAction::Discard { paths, untracked } => discard(paths, untracked),
        GitAction::BranchCreate { name } => {
            check_name(name)?;
            let mut command = without_paths(["checkout", "-q", "-b"]);
            command.push(name.clone());
            Ok(vec![command])
        }
        GitAction::Checkout { branch } => {
            check_name(branch)?;
            // The `--` makes it a branch even when a file has the same name.
            let mut command = without_paths(["checkout", "-q"]);
            command.extend([branch.clone(), "--".into()]);
            Ok(vec![command])
        }
        GitAction::BranchTrack { name, remote } => {
            check_name(name)?;
            check_name(remote)?;
            let mut command = without_paths(["checkout", "-q", "-b"]);
            let from = format!("refs/remotes/{remote}");
            command.extend([name.clone(), "--track".into(), from, "--".into()]);
            Ok(vec![command])
        }
        GitAction::StashPush {
            message,
            include_untracked,
        } => stash_push(message, *include_untracked),
        GitAction::StashPop => Ok(vec![without_paths(["stash", "pop", "-q"])]),
        GitAction::Tag { name, message } => tag(name, message),
        GitAction::WorktreeAdd { .. } | GitAction::WorktreeRemove { .. } => worktree::plan(action),
        GitAction::Resolve { path, .. } => check_paths(std::slice::from_ref(path)).map(|()| vec![]),
        other if integrate::handles(other) => integrate::plan(other),
        GitAction::RemoteAdd { .. }
        | GitAction::RemoteRename { .. }
        | GitAction::RemoteSetUrl { .. }
        | GitAction::RemoteRemove { .. }
        | GitAction::Init => remote::plan(action),
        other => manage::plan(other),
    }
}

/// One line for the output area. A message is the user's own text and is not repeated there.
/// `branch -m` renames instead, and its names stay.
fn shown(command: &[String]) -> String {
    let mut parts = vec!["git"];
    let mut hide = false;
    let mut args = command
        .iter()
        .filter(|arg| *arg != MAGIC_PATHSPECS)
        .peekable();
    let messages = args.peek().is_some_and(|verb| *verb != "branch");
    for arg in args {
        parts.push(if hide { "…" } else { arg });
        hide = messages && arg == "-m";
    }
    let text = parts.join(" ");
    let mut line: String = text
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_SHOWN)
        .collect();
    if text.chars().filter(|c| !c.is_control()).count() > MAX_SHOWN {
        line.push('…');
    }
    line
}

/// Asked only after a commit failed: the same strict check Git makes, by its exit code instead of
/// by the words of its message, which also come after a hook's output.
async fn identity_missing(host: &GitHost, root: &str) -> bool {
    let commands = [
        args(["var", "GIT_AUTHOR_IDENT"]),
        args(["var", "GIT_COMMITTER_IDENT"]),
    ];
    let limits = Limits {
        timeout: IDENTITY_TIMEOUT,
        max_output: 64 * 1024,
    };
    git_run(host, root, &commands, limits)
        .await
        .is_ok_and(|output| !matches!(output.exit, Some(0) | Some(NO_GIT)))
}

async fn failed(
    host: &GitHost,
    root: &str,
    action: &GitAction,
    output: &Output,
    commands: Vec<String>,
) -> GitApplyResult {
    let mut detail = first_line(&output.stderr);
    if detail.is_empty() {
        // `stash pop` and `commit` report some failures on stdout.
        detail = first_line(&output.stdout);
    }
    let reason = if output.exit == Some(NO_GIT) {
        detail = host.no_git_text().into();
        FailReason::NoGit
    } else if matches!(action, GitAction::Commit { .. }) && identity_missing(host, root).await {
        FailReason::Identity
    } else if let GitAction::BranchDelete { name, force: false } = action
        && manage::unmerged(host, root, name).await
    {
        FailReason::NotMerged
    } else {
        FailReason::Git
    };
    GitApplyResult::Failed {
        commands,
        reason,
        detail,
    }
}

/// An action refused before Git was asked, or whose run gave no answer: there is no detail to show.
fn stop(commands: Vec<String>, reason: FailReason) -> GitApplyResult {
    GitApplyResult::Failed {
        commands,
        reason,
        detail: String::new(),
    }
}

fn failure(commands: Vec<String>, failure: Failure) -> Result<GitApplyResult> {
    match failure {
        Failure::TimedOut => Ok(stop(commands, FailReason::Timeout)),
        Failure::TooLarge => Ok(stop(commands, FailReason::TooLarge)),
        Failure::Other(message) => Err(message),
    }
}

/// `root` is the repository's top folder, since paths in an action are relative to it.
pub async fn apply(host: &GitHost, root: &str, action: &GitAction) -> Result<GitApplyResult> {
    let limits = Limits {
        timeout: TIMEOUT,
        max_output: MAX_OUTPUT,
    };
    let mut commands = Vec::new();
    if let GitAction::Lines(choice) = action {
        return lines::apply(host, root, choice).await;
    }
    let planned = plan(action)?;
    if matches!(
        action,
        GitAction::WorktreeAdd { .. } | GitAction::WorktreeRemove { .. }
    ) {
        return worktree::apply(host, root, action, planned).await;
    }
    if let GitAction::IgnoreAdd { pattern } = action {
        return manage::ignore_add(host, root, pattern).await;
    }
    if let GitAction::Resolve { path, side, check } = action {
        return conflict::resolve(host, root, path, *side, *check).await;
    }
    if integrate::handles(action) {
        return integrate::apply(host, root, action, planned).await;
    }
    if let Some((revision, hash)) = manage::expected(action) {
        match manage::points_at(host, root, &revision, hash).await {
            Ok(true) => {}
            Ok(false) => return Ok(stop(Vec::new(), FailReason::Changed)),
            Err(e) => return failure(Vec::new(), e),
        }
    }
    for command in planned {
        commands.push(shown(&command));
        let output = match git_run(host, root, std::slice::from_ref(&command), limits).await {
            Ok(output) => output,
            Err(e) => return failure(commands, e),
        };
        if output.exit != Some(0) {
            return Ok(failed(host, root, action, &output, commands).await);
        }
    }
    Ok(GitApplyResult::Done { commands })
}

#[tauri::command]
pub async fn git_apply(
    state: tauri::State<'_, AppState>,
    source: Source,
    root: String,
    action: GitAction,
) -> Result<GitApplyResult> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    if let GitAction::Lines(choice) = &action {
        return lines::apply_seen(state, source, &host, &root, choice).await;
    }
    apply(&host, &root, &action).await
}

mod conflict;
mod integrate;
pub(crate) mod lines;
mod manage;
pub mod remote;
#[cfg(test)]
mod tests;
mod worktree;
