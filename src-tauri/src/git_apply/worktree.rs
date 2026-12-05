//! Adding and removing worktrees (AW.6), only when the user asks. Planned like the other actions,
//! with checks Git does not make: a new worktree's path must not exist at all, and a removal is
//! of a linked worktree without changes, whose folder links are removed first on this PC's
//! Windows (see `git_worktrees::BREAKS_LINKS`).
use super::{
    FailReason, GitAction, GitApplyResult, MAX_PATH, Msg, Result, check_name, failed, shown,
    without_paths,
};
use crate::{
    git_run::{GitHost, args, git_run, sh_run},
    git_worktrees::{self, BREAKS_LINKS},
    remote_exec::{Failure, Limits, quote},
};
use std::{path::PathBuf, time::Duration};

const LIMITS: Limits = Limits {
    timeout: Duration::from_secs(120),
    max_output: 1024 * 1024,
};
const CHECK_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(10),
    max_output: 64 * 1024,
};
/// The most removed links the output area names one by one.
const MAX_LINKS_SHOWN: usize = 20;

/// An absolute folder, in the form Git and the shell read the same way. Where it must be absolute
/// depends on the host, which `GitHost::check_folder` decides when the action runs.
fn check_path(path: &str) -> Result<()> {
    if path.is_empty()
        || path.len() > MAX_PATH
        || path.chars().any(char::is_control)
        || path.starts_with('-')
        || path.split(['/', '\\']).any(|part| part == "..")
    {
        return Err(Msg::NATIVE_GIT_WORKTREES_PATH_IS_INVALID.into());
    }
    Ok(())
}

pub(super) fn plan(action: &GitAction) -> Result<Vec<Vec<String>>> {
    match action {
        GitAction::WorktreeAdd {
            path,
            branch,
            create,
        } => {
            check_path(path)?;
            check_name(branch)?;
            // A checkout hook may use pathspecs of its own, as a commit hook may.
            let mut command = without_paths(["worktree", "add", "-q"]);
            if *create {
                command.extend(["-b".to_string(), branch.clone()]);
            }
            command.extend(["--".to_string(), path.clone()]);
            if !*create {
                command.push(branch.clone());
            }
            Ok(vec![command])
        }
        GitAction::WorktreeRemove { path } => {
            check_path(path)?;
            let mut command = args(["worktree", "remove", "--"]);
            command.push(path.clone());
            Ok(vec![command])
        }
        _ => Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into()),
    }
}

/// Whether anything, even a broken link, is at `path`. `None` when it cannot be told, and Git
/// then decides.
async fn taken(host: &GitHost, root: &str, path: &str) -> Option<bool> {
    if matches!(host, GitHost::Native(_)) {
        return match tokio::fs::symlink_metadata(path).await {
            Ok(_) => Some(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(false),
            Err(_) => None,
        };
    }
    let script = format!("p={}\n[ -e \"$p\" ] || [ -L \"$p\" ]\n", quote(path));
    match sh_run(host, root, &script, CHECK_LIMITS).await.ok()?.exit {
        Some(0) => Some(true),
        Some(1) => Some(false),
        _ => None,
    }
}

fn stopped(commands: Vec<String>, reason: FailReason, detail: String) -> GitApplyResult {
    GitApplyResult::Failed {
        commands,
        reason,
        detail,
    }
}

fn failure(commands: Vec<String>, failure: Failure) -> Result<GitApplyResult> {
    match failure {
        Failure::TimedOut => Ok(stopped(commands, FailReason::Timeout, String::new())),
        Failure::TooLarge => Ok(stopped(commands, FailReason::TooLarge, String::new())),
        Failure::Other(message) => Err(message),
    }
}

/// What must hold before Git removes the worktree at `path`, and the links removed for it.
async fn before_remove(
    host: &GitHost,
    root: &str,
    path: &str,
    commands: &mut Vec<String>,
) -> Result<Option<GitApplyResult>> {
    // Git refuses a locked one without a double `--force`; its links must not go for nothing.
    if git_worktrees::linked(host, root, path).await?.locked {
        return Err(Msg::NATIVE_GIT_WORKTREES_LOCKED.into());
    }
    match git_worktrees::changes(host, path).await {
        Ok(0) => {}
        Ok(_) => return Ok(Some(stopped(Vec::new(), FailReason::Dirty, String::new()))),
        Err(e) => return failure(Vec::new(), e).map(Some),
    }
    if !(BREAKS_LINKS && matches!(host, GitHost::Native(_))) {
        return Ok(None);
    }
    let folder = PathBuf::from(path);
    let broken = tokio::task::spawn_blocking(move || git_worktrees::break_links(&folder))
        .await
        .map_err(|e| e.to_string())?;
    match broken {
        Ok(removed) => {
            let more = removed.len().saturating_sub(MAX_LINKS_SHOWN);
            commands.extend(
                removed
                    .iter()
                    .take(MAX_LINKS_SHOWN)
                    .map(|link| format!("rmdir {link}")),
            );
            if more > 0 {
                commands.push(format!("rmdir … (+{more})"));
            }
            Ok(None)
        }
        Err(detail) => Ok(Some(stopped(commands.clone(), FailReason::Links, detail))),
    }
}

pub(super) async fn apply(
    host: &GitHost,
    root: &str,
    action: &GitAction,
    planned: Vec<Vec<String>>,
) -> Result<GitApplyResult> {
    let mut commands = Vec::new();
    match action {
        GitAction::WorktreeAdd { path, .. } => {
            host.check_folder(path)?;
            if taken(host, root, path).await == Some(true) {
                return Ok(stopped(commands, FailReason::Exists, path.clone()));
            }
        }
        GitAction::WorktreeRemove { path } => {
            host.check_folder(path)?;
            if let Some(stop) = before_remove(host, root, path, &mut commands).await? {
                return Ok(stop);
            }
        }
        _ => return Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into()),
    }
    for command in planned {
        commands.push(shown(&command));
        let output = match git_run(host, root, std::slice::from_ref(&command), LIMITS).await {
            Ok(output) => output,
            Err(e) => return failure(commands, e),
        };
        if output.exit != Some(0) {
            return Ok(failed(host, root, action, &output, commands).await);
        }
    }
    Ok(GitApplyResult::Done { commands })
}

#[cfg(test)]
mod tests;
