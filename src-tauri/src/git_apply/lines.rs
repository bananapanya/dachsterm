//! Staging, unstaging and discarding chosen lines of one file (GV.1). The patch comes from Git's
//! own diff (`patch::pick`) and goes to `git apply` on stdin, checked with `--check` first so that
//! a patch that no longer fits changes nothing.
//!
//! GV.0 measured what `git apply` does on this PC's Git for Windows, WSL and a Linux server:
//! - The index (stage, unstage) gets exactly the chosen lines whatever `core.autocrlf` says,
//!   since Git's diff is of the converted text the index holds.
//! - The working tree (discard) is read through Git's conversion and written back through it, so
//!   a file that checkout would write differently loses its own line endings everywhere, such as
//!   a CRLF file under `autocrlf=input`, mixed endings under `autocrlf=true`, or UTF-16 whose BOM
//!   order Git for Windows writes the other way. `round_trips` refuses that before anything runs.
//! - A filter (Git LFS and the like) makes Git's diff a diff of what it stores, not of what the
//!   tab shows, so a filtered file is refused.
use super::{FailReason, GitApplyResult, Msg, Result, check_paths, first_line, shown};
use crate::{
    AppState,
    git_diff::{
        MAX_FILE,
        sides::{self, Compare, Side},
    },
    git_run::{GitHost, args, git_run, git_run_input},
    remote_exec::{Failure, Limits, Output},
    source::Source,
};
use serde::Deserialize;
use std::time::Duration;

pub(crate) mod patch;
#[cfg(test)]
mod tests;

const MAX_RANGES: usize = 1000;
const MAX_LINE: u32 = 10_000_000;
const MAX_HASH: usize = 128;
const CHECK_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(10),
    max_output: 64 * 1024,
};
/// Two sides of the largest file a diff tab shows, and a mark on each of their lines.
const DIFF_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(60),
    max_output: 3 * MAX_FILE as usize + 64 * 1024,
};
const READ_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(60),
    max_output: 2 * MAX_FILE as usize,
};
const APPLY_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(120),
    max_output: 1024 * 1024,
};

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LineOp {
    /// Into the index, from the diff of the index and the working tree.
    Stage,
    /// Out of the index, from the diff of HEAD and the index.
    Unstage,
    /// Out of the working tree, from the diff of the index and the working tree.
    Discard,
}

/// The hashes of the two sides the window showed, as `git_file_diff` gave them. Null is a side
/// with no file.
#[derive(Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Seen {
    pub original: Option<String>,
    pub modified: Option<String>,
}

#[derive(Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineChoice {
    pub path: String,
    /// HEAD's name of a staged rename, for `unstage`.
    pub old_path: Option<String>,
    pub op: LineOp,
    /// For `stage`: the file is untracked, so it is added with no content first (`add -N`).
    pub untracked: bool,
    /// Lines on the diff's left and right sides, from 1 and inclusive.
    pub old: Vec<patch::Range>,
    pub new: Vec<patch::Range>,
    pub seen: Seen,
}

fn invalid() -> String {
    Msg::NATIVE_GIT_APPLY_LINE_RANGES_INVALID.into()
}

fn check(choice: &LineChoice) -> Result<()> {
    check_paths(std::slice::from_ref(&choice.path))?;
    if let Some(old) = &choice.old_path {
        check_paths(std::slice::from_ref(old))?;
    }
    let ranges = |ranges: &[patch::Range]| {
        ranges.len() <= MAX_RANGES
            && ranges
                .iter()
                .all(|&[from, to]| from >= 1 && from <= to && to <= MAX_LINE)
    };
    let hash = |hash: &Option<String>| hash.as_ref().is_none_or(|h| h.len() <= MAX_HASH);
    let fits = match choice.op {
        LineOp::Stage => choice.old_path.is_none(),
        LineOp::Unstage => !choice.untracked,
        LineOp::Discard => !choice.untracked && choice.old_path.is_none(),
    };
    if !fits
        || !ranges(&choice.old)
        || !ranges(&choice.new)
        || choice.old.len() + choice.new.len() == 0
        || !hash(&choice.seen.original)
        || !hash(&choice.seen.modified)
    {
        return Err(invalid());
    }
    Ok(())
}

/// The diff tab the lines were chosen in.
fn compare(choice: &LineChoice) -> Compare {
    match choice.op {
        LineOp::Unstage => Compare::HeadIndex,
        LineOp::Stage if choice.untracked => Compare::Untracked,
        _ => Compare::IndexWorktree {
            deleted: choice.seen.modified.is_none(),
        },
    }
}

/// `None` when the side is as the window showed it.
fn differs(side: &Side, seen: &Option<String>) -> Option<FailReason> {
    match side {
        Side::Absent if seen.is_none() => None,
        Side::Text { hash, .. } if seen.as_deref() == Some(hash) => None,
        Side::Binary { .. } => Some(FailReason::Binary),
        Side::TooLarge => Some(FailReason::TooLarge),
        _ => Some(FailReason::Changed),
    }
}

/// The early end of a step: an answer for the window, or an error to show as it is.
enum Stop {
    Answer(GitApplyResult),
    Error(String),
}

struct Run<'a> {
    host: &'a GitHost,
    root: &'a str,
    commands: Vec<String>,
}

impl Run<'_> {
    fn failed(&self, reason: FailReason, detail: String) -> Stop {
        Stop::Answer(GitApplyResult::Failed {
            commands: self.commands.clone(),
            reason,
            detail,
        })
    }

    /// One Git command, which must succeed. `shown` puts it in the output area.
    async fn git(
        &mut self,
        command: Vec<String>,
        input: Option<&[u8]>,
        limits: Limits,
        listed: bool,
    ) -> std::result::Result<Output, Stop> {
        if listed {
            self.commands.push(shown(&command));
        }
        let output = match input {
            Some(input) => git_run_input(self.host, self.root, &command, input, limits).await,
            None => git_run(self.host, self.root, &[command], limits).await,
        };
        let output = match output {
            Ok(output) => output,
            Err(Failure::TimedOut) => return Err(self.failed(FailReason::Timeout, String::new())),
            Err(Failure::TooLarge) => return Err(self.failed(FailReason::TooLarge, String::new())),
            Err(Failure::Other(message)) => return Err(Stop::Error(message)),
        };
        if output.exit == Some(crate::git_run::NO_GIT) {
            return Err(self.failed(FailReason::NoGit, self.host.no_git_text().into()));
        }
        if output.exit != Some(0) {
            let mut detail = first_line(&output.stderr);
            if detail.is_empty() {
                detail = first_line(&output.stdout);
            }
            return Err(self.failed(FailReason::Git, detail));
        }
        Ok(output)
    }
}

/// Whether a filter attribute applies to `path`. Its diff would then be of what Git stores.
async fn filtered(run: &mut Run<'_>, path: &str) -> std::result::Result<bool, Stop> {
    let mut command = args(["check-attr", "-z", "filter", "--"]);
    command.push(path.into());
    let output = run.git(command, None, CHECK_LIMITS, false).await?;
    let value = output.stdout.split(|b| *b == 0).nth(2).unwrap_or_default();
    Ok(!matches!(value, b"unspecified" | b"unset"))
}

/// Whether checking out what Git would store for the working tree file gives back the same
/// bytes. `git apply` writes the whole file that way, so otherwise it would change lines the user
/// did not choose.
async fn round_trips(run: &mut Run<'_>, path: &str) -> std::result::Result<bool, Stop> {
    let trimmed = |output: Output| String::from_utf8_lossy(&output.stdout).trim().to_string();
    let mut store = args(["hash-object", "-w", "--"]);
    store.push(path.into());
    let stored = trimmed(run.git(store, None, CHECK_LIMITS, false).await?);
    let checkout = vec![
        "cat-file".into(),
        "--filters".into(),
        format!("--path={path}"),
        stored,
    ];
    let written = run.git(checkout, None, READ_LIMITS, false).await?.stdout;
    let mut raw = args(["hash-object", "--no-filters", "--"]);
    raw.push(path.into());
    let raw = trimmed(run.git(raw, None, CHECK_LIMITS, false).await?);
    let again = args(["hash-object", "--no-filters", "--stdin"]);
    let again = trimmed(run.git(again, Some(&written), CHECK_LIMITS, false).await?);
    Ok(raw == again)
}

fn diff_command(choice: &LineChoice) -> Vec<String> {
    let mut command = args([
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--unified=3",
        "--src-prefix=a/",
        "--dst-prefix=b/",
    ]);
    if choice.op == LineOp::Unstage {
        command.push("--cached".into());
    }
    match (&choice.old_path, choice.op) {
        (Some(old), LineOp::Unstage) => {
            command.extend(["-M".into(), "--".into(), old.clone()]);
        }
        _ => command.extend(["--no-renames".into(), "--".into()]),
    }
    command.push(choice.path.clone());
    command
}

fn refused(refusal: patch::Refusal) -> FailReason {
    match refusal {
        patch::Refusal::Binary => FailReason::Binary,
        patch::Refusal::Unsupported => FailReason::Unsupported,
        patch::Refusal::NoLines => FailReason::NoLines,
    }
}

async fn stage_lines(run: &mut Run<'_>, choice: &LineChoice) -> std::result::Result<(), Stop> {
    let diff = run
        .git(diff_command(choice), None, DIFF_LIMITS, false)
        .await?;
    let reverse = choice.op != LineOp::Stage;
    let picked = patch::pick(&diff.stdout, &choice.old, &choice.new, reverse)
        .map_err(|refusal| run.failed(refused(refusal), String::new()))?;
    if choice.op == LineOp::Discard && !picked.new_absent && !round_trips(run, &choice.path).await?
    {
        return Err(run.failed(FailReason::LineEndings, String::new()));
    }
    apply_patch(run, choice.op, &picked.patch).await
}

/// `git apply --check`, and `git apply` only when that passed.
async fn apply_patch(run: &mut Run<'_>, op: LineOp, patch: &[u8]) -> std::result::Result<(), Stop> {
    let mut apply = args(["apply"]);
    match op {
        LineOp::Stage => apply.push("--cached".into()),
        LineOp::Unstage => apply.extend(["--cached".into(), "-R".into()]),
        LineOp::Discard => apply.push("-R".into()),
    }
    // `apply.whitespace=fix` in a config would change the lines; `error` would refuse them.
    apply.push("--whitespace=nowarn".into());
    let mut check = apply.clone();
    check.extend(["--check".into(), "-".into()]);
    apply.push("-".into());
    run.git(check, Some(patch), APPLY_LIMITS, true).await?;
    run.git(apply, Some(patch), APPLY_LIMITS, true)
        .await
        .map(drop)
}

/// Applies the chosen lines without asking what the window showed. `root` is the repository's
/// top folder.
pub(crate) async fn apply(
    host: &GitHost,
    root: &str,
    choice: &LineChoice,
) -> Result<GitApplyResult> {
    check(choice)?;
    let mut run = Run {
        host,
        root,
        commands: Vec::new(),
    };
    let mut added = false;
    let done = async {
        if filtered(&mut run, &choice.path).await? {
            return Err(run.failed(FailReason::Filtered, String::new()));
        }
        if choice.untracked {
            // Taking the entry out again after a failure must not take out one that was there.
            let mut listed = args(["ls-files", "-z", "--"]);
            listed.push(choice.path.clone());
            if !run
                .git(listed, None, CHECK_LIMITS, false)
                .await?
                .stdout
                .is_empty()
            {
                return Err(run.failed(FailReason::Changed, String::new()));
            }
            let mut add = args(["add", "-N", "--"]);
            add.push(choice.path.clone());
            run.git(add, None, CHECK_LIMITS, true).await?;
            added = true;
        }
        stage_lines(&mut run, choice).await
    }
    .await;
    if done.is_err() && added {
        // The empty entry `add -N` made would show the file as staged.
        let mut undo = args(["rm", "--cached", "-q", "--"]);
        undo.push(choice.path.clone());
        let _ = git_run(host, root, &[undo], CHECK_LIMITS).await;
    }
    match done {
        Ok(()) => Ok(GitApplyResult::Done {
            commands: run.commands,
        }),
        Err(Stop::Answer(answer)) => Ok(answer),
        Err(Stop::Error(message)) => Err(message),
    }
}

/// `apply`, when the file's two sides are still the ones the window showed: the chosen lines are
/// line numbers of those sides.
pub(super) async fn apply_seen(
    state: tauri::State<'_, AppState>,
    source: Source,
    host: &GitHost,
    root: &str,
    choice: &LineChoice,
) -> Result<GitApplyResult> {
    check(choice)?;
    let now = sides::git_file_diff(
        state,
        source,
        root.to_string(),
        choice.path.clone(),
        choice.old_path.clone(),
        compare(choice),
    )
    .await?;
    let changed = differs(&now.original, &choice.seen.original)
        .or_else(|| differs(&now.modified, &choice.seen.modified));
    if let Some(reason) = changed {
        return Ok(GitApplyResult::Failed {
            commands: Vec::new(),
            reason,
            detail: String::new(),
        });
    }
    apply(host, root, choice).await
}
