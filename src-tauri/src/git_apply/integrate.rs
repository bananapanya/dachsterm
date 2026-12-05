//! Merge, rebase and the commit graph's actions (GV.6), and continuing or aborting what one of them
//! left in progress. Git runs without a terminal, so no command may wait for an editor: `merge`
//! and `revert` say `--no-edit`, and `git_run` names `:` as the editor for the rest.
//!
//! When Git stops part way, the operation it left in progress is read from the repository rather
//! than from its words, and the answer is `Paused` instead of a failure. A refusal for changes in
//! the way is told the same way: from the working tree after the exit code, not from the message.
use super::{
    FailReason, GitAction, GitApplyResult, MAX_OUTPUT, Msg, Result, TIMEOUT, check_name,
    check_text, failed, manage, shown, without_paths,
};
use crate::{
    git_graph::check_hash,
    git_run::{GitHost, NO_GIT, args, git_run},
    git_status::{
        first_line,
        progress::{self, Operation},
    },
    remote_exec::{Failure, Limits, Output},
};
use serde::Deserialize;
use std::time::Duration;

const CHECK_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(30),
    max_output: 1024 * 1024,
};
const BRANCHES: [&str; 2] = ["refs/heads/", "refs/remotes/"];

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SequenceStep {
    Continue,
    Skip,
    Abort,
}

pub(super) fn handles(action: &GitAction) -> bool {
    matches!(
        action,
        GitAction::Merge { .. }
            | GitAction::Rebase { .. }
            | GitAction::CherryPick { .. }
            | GitAction::Revert { .. }
            | GitAction::CheckoutCommit { .. }
            | GitAction::BranchAt { .. }
            | GitAction::Sequence { .. }
    )
}

/// A local or remote branch by its full name, which no option or other kind of ref can be.
fn check_branch(reference: &str) -> Result<()> {
    match BRANCHES.iter().find_map(|ns| reference.strip_prefix(ns)) {
        Some(name) => check_name(name),
        None => Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into()),
    }
}

fn then(mut command: Vec<String>, rest: &[&str]) -> Vec<String> {
    command.extend(rest.iter().map(|part| part.to_string()));
    command
}

fn commit_with(message: &str) -> Result<Vec<String>> {
    check_text(message, Msg::NATIVE_GIT_APPLY_COMMIT_MESSAGE.text())?;
    Ok(then(without_paths(["commit", "-q"]), &["-m", message]))
}

/// Each one runs hooks, which may use pathspecs of their own: see `without_paths`.
pub(super) fn plan(action: &GitAction) -> Result<Vec<Vec<String>>> {
    match action {
        GitAction::Merge { name, head } => {
            check_branch(name)?;
            check_hash(head)?;
            Ok(vec![then(without_paths(["merge", "--no-edit"]), &[name])])
        }
        GitAction::Rebase { onto, head } => {
            check_branch(onto)?;
            check_hash(head)?;
            Ok(vec![then(without_paths(["rebase"]), &[onto])])
        }
        GitAction::CherryPick { commit, head } => {
            check_hash(commit)?;
            check_hash(head)?;
            Ok(vec![then(without_paths(["cherry-pick"]), &[commit])])
        }
        GitAction::Revert {
            commit,
            head,
            message,
        } => {
            check_hash(commit)?;
            check_hash(head)?;
            if message.trim().is_empty() {
                return Ok(vec![then(
                    without_paths(["revert", "--no-edit"]),
                    &[commit],
                )]);
            }
            // `revert` takes no message, so the commit is made apart with the user's.
            Ok(vec![
                then(without_paths(["revert", "--no-commit"]), &[commit]),
                commit_with(message)?,
            ])
        }
        GitAction::CheckoutCommit { commit } => {
            check_hash(commit)?;
            Ok(vec![then(
                without_paths(["checkout", "-q", "--detach"]),
                &[commit, "--"],
            )])
        }
        GitAction::BranchAt {
            name,
            commit,
            checkout,
        } => {
            check_name(name)?;
            check_hash(commit)?;
            Ok(vec![if *checkout {
                then(
                    without_paths(["checkout", "-q", "-b"]),
                    &[name, commit, "--"],
                )
            } else {
                then(args(["branch", "--"]), &[name, commit])
            }])
        }
        GitAction::Sequence {
            operation,
            step,
            message,
        } => {
            let verb = operation.verb();
            Ok(vec![match step {
                SequenceStep::Continue
                    if *operation != Operation::Rebase && !message.trim().is_empty() =>
                {
                    commit_with(message)?
                }
                SequenceStep::Continue => without_paths([verb, "--continue"]),
                SequenceStep::Skip if *operation == Operation::Merge => {
                    return Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into());
                }
                SequenceStep::Skip => without_paths([verb, "--skip"]),
                SequenceStep::Abort => without_paths([verb, "--abort"]),
            }])
        }
        _ => Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into()),
    }
}

/// The HEAD the window showed, which must still be HEAD.
fn expected_head(action: &GitAction) -> Option<&str> {
    match action {
        GitAction::Merge { head, .. }
        | GitAction::Rebase { head, .. }
        | GitAction::CherryPick { head, .. }
        | GitAction::Revert { head, .. } => Some(head),
        _ => None,
    }
}

/// Whether the action changes the working tree, where changes not committed can be in the way.
fn touches_files(action: &GitAction) -> bool {
    !matches!(
        action,
        GitAction::Sequence { .. }
            | GitAction::BranchAt {
                checkout: false,
                ..
            }
    )
}

/// How many files are still unresolved.
pub(super) async fn unmerged(host: &GitHost, root: &str) -> std::result::Result<u32, Failure> {
    let command = args([
        "diff",
        "--no-ext-diff",
        "--name-only",
        "--diff-filter=U",
        "-z",
    ]);
    let output = git_run(host, root, &[command], CHECK_LIMITS).await?;
    let count = output
        .stdout
        .split(|b| *b == 0)
        .filter(|name| !name.is_empty())
        .count();
    Ok(u32::try_from(count).unwrap_or(u32::MAX))
}

/// Anything changed or untracked. So much that it cannot be listed is changed too.
async fn dirty(host: &GitHost, root: &str) -> std::result::Result<bool, Failure> {
    match git_run(
        host,
        root,
        &[args(["status", "--porcelain", "-z"])],
        CHECK_LIMITS,
    )
    .await
    {
        Ok(output) => Ok(output.exit == Some(0) && !output.stdout.is_empty()),
        Err(Failure::TooLarge) => Ok(true),
        Err(e) => Err(e),
    }
}

/// Whether the index holds changes, which `revert --no-commit` would commit along.
async fn staged(host: &GitHost, root: &str) -> std::result::Result<bool, Failure> {
    let command = args(["diff", "--cached", "--quiet", "--no-ext-diff"]);
    let output = git_run(host, root, &[command], CHECK_LIMITS).await?;
    Ok(output.exit != Some(0))
}

/// `feat` rather than `refs/heads/feat`, which Git would write into the merge commit's message and
/// the conflict markers, unless the short name means something else here.
async fn merge_name(host: &GitHost, root: &str, full: &str) -> String {
    let short = BRANCHES
        .iter()
        .find_map(|ns| full.strip_prefix(ns))
        .unwrap_or(full);
    let mut command = args(["rev-parse", "--verify", "-q", "--symbolic-full-name"]);
    command.push(short.to_string());
    match git_run(host, root, &[command], CHECK_LIMITS).await {
        Ok(output)
            if output.exit == Some(0) && String::from_utf8_lossy(&output.stdout).trim() == full =>
        {
            short.to_string()
        }
        _ => full.to_string(),
    }
}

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

fn detail(output: &Output) -> String {
    let line = first_line(&output.stderr);
    if line.is_empty() {
        first_line(&output.stdout)
    } else {
        line
    }
}

/// What holds before Git is asked, or why it is not.
async fn before(
    host: &GitHost,
    root: &str,
    action: &GitAction,
) -> std::result::Result<Option<FailReason>, Failure> {
    if let Some(head) = expected_head(action)
        && !manage::points_at(host, root, "HEAD", head).await?
    {
        return Ok(Some(FailReason::Changed));
    }
    if let GitAction::Revert { message, .. } = action
        && !message.trim().is_empty()
        && staged(host, root).await?
    {
        return Ok(Some(FailReason::Uncommitted));
    }
    if let GitAction::Sequence {
        operation, step, ..
    } = action
    {
        if progress::operation(host, root).await? != Some(*operation) {
            return Ok(Some(FailReason::Changed));
        }
        if *step == SequenceStep::Continue && unmerged(host, root).await? > 0 {
            return Ok(Some(FailReason::Conflicts));
        }
    }
    Ok(None)
}

/// A command that failed: stopped with an operation in progress, refused for changes in the way,
/// or an ordinary failure.
async fn after_failure(
    host: &GitHost,
    root: &str,
    action: &GitAction,
    output: &Output,
    commands: Vec<String>,
) -> GitApplyResult {
    let aborting = matches!(
        action,
        GitAction::Sequence {
            step: SequenceStep::Abort,
            ..
        }
    );
    if output.exit != Some(NO_GIT) && !aborting {
        if let Ok(Some(operation)) = progress::operation(host, root).await {
            return GitApplyResult::Paused {
                commands,
                operation,
                conflicts: unmerged(host, root).await.unwrap_or(0),
                detail: detail(output),
            };
        }
        if touches_files(action) && dirty(host, root).await.unwrap_or(false) {
            return GitApplyResult::Failed {
                commands,
                reason: FailReason::Uncommitted,
                detail: detail(output),
            };
        }
    }
    failed(host, root, action, output, commands).await
}

pub(super) async fn apply(
    host: &GitHost,
    root: &str,
    action: &GitAction,
    mut planned: Vec<Vec<String>>,
) -> Result<GitApplyResult> {
    match before(host, root, action).await {
        Ok(None) => {}
        Ok(Some(reason)) => return Ok(stop(Vec::new(), reason)),
        Err(e) => return failure(Vec::new(), e),
    }
    if let (GitAction::Merge { name, .. }, Some(command)) = (action, planned.first_mut())
        && let Some(last) = command.last_mut()
    {
        *last = merge_name(host, root, name).await;
    }
    let limits = Limits {
        timeout: TIMEOUT,
        max_output: MAX_OUTPUT,
    };
    let mut commands = Vec::new();
    for command in planned {
        commands.push(shown(&command));
        let output = match git_run(host, root, std::slice::from_ref(&command), limits).await {
            Ok(output) => output,
            Err(e) => return failure(commands, e),
        };
        if output.exit != Some(0) {
            return Ok(after_failure(host, root, action, &output, commands).await);
        }
    }
    Ok(GitApplyResult::Done { commands })
}

#[cfg(test)]
pub(super) mod tests;
