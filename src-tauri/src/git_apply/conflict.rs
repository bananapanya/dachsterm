//! An unresolved file resolved from the Git view (GV.8): taken whole from one side, or marked
//! resolved as the user left it. Which sides exist is read from the index's stages, so a side that
//! deleted the file is taken by deleting it rather than by a checkout Git would refuse.
use super::{FailReason, GitAction, GitApplyResult, Result, TIMEOUT, failed, shown};
use crate::{
    git_run::{GitHost, git_run},
    remote_exec::{Failure, Limits},
};
use serde::Deserialize;
use std::time::Duration;

const CHECK_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(10),
    max_output: 64 * 1024,
};
/// A start or end marker of Git's size, alone or followed by the side's name. The middle line
/// `=======` is also an ordinary heading underline, so it is not looked for.
const MARKERS: &str = "^(<<<<<<<|>>>>>>>)( |$)";

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ResolveSide {
    /// Stage 2: the current branch, or in a rebase what it is being rebased onto.
    Ours,
    /// Stage 3: what is being brought in.
    Theirs,
    /// The working tree file as it is.
    Resolved,
}

fn with_path(parts: &[&str], path: &str) -> Vec<String> {
    let mut command: Vec<String> = parts.iter().map(|part| part.to_string()).collect();
    command.extend(["--".to_string(), path.to_string()]);
    command
}

/// The stages the index holds for `path`: 1 is the common base, 2 ours, 3 theirs. None when the
/// file is not unresolved.
async fn stages(host: &GitHost, root: &str, path: &str) -> std::result::Result<Vec<u8>, Failure> {
    let output = git_run(
        host,
        root,
        &[with_path(&["ls-files", "-u", "-z"], path)],
        CHECK_LIMITS,
    )
    .await?;
    let mut stages: Vec<u8> = output
        .stdout
        .split(|b| *b == 0)
        .filter_map(|record| {
            let head = record.split(|b| *b == b'\t').next()?;
            let stage = std::str::from_utf8(head).ok()?.rsplit(' ').next()?;
            stage.parse().ok()
        })
        .collect();
    stages.dedup();
    Ok(stages)
}

/// Whether the file still has a start or end marker. By exit code: 0 found, 1 not.
async fn has_markers(host: &GitHost, root: &str, path: &str) -> std::result::Result<bool, Failure> {
    let command = with_path(&["grep", "-q", "-I", "-E", "-e", MARKERS], path);
    let output = git_run(host, root, &[command], CHECK_LIMITS).await?;
    Ok(output.exit == Some(0))
}

/// The commands that take `side`, given the stages there are.
fn plan(path: &str, side: ResolveSide, stages: &[u8]) -> Vec<Vec<String>> {
    let (stage, flag) = match side {
        ResolveSide::Ours => (2, "--ours"),
        ResolveSide::Theirs => (3, "--theirs"),
        ResolveSide::Resolved => return vec![with_path(&["add", "-A"], path)],
    };
    if stages.contains(&stage) {
        vec![
            with_path(&["checkout", "-q", flag], path),
            with_path(&["add"], path),
        ]
    } else {
        // That side deleted the file.
        vec![with_path(&["rm", "-q"], path)]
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

pub(super) async fn resolve(
    host: &GitHost,
    root: &str,
    path: &str,
    side: ResolveSide,
    check: bool,
) -> Result<GitApplyResult> {
    let stages = match stages(host, root, path).await {
        Ok(stages) => stages,
        Err(e) => return failure(Vec::new(), e),
    };
    // Resolved since the list was drawn.
    if stages.is_empty() {
        return Ok(stop(Vec::new(), FailReason::Changed));
    }
    if side == ResolveSide::Resolved && check {
        match has_markers(host, root, path).await {
            Ok(true) => return Ok(stop(Vec::new(), FailReason::Markers)),
            Ok(false) => {}
            Err(e) => return failure(Vec::new(), e),
        }
    }
    let limits = Limits {
        timeout: TIMEOUT,
        max_output: 1024 * 1024,
    };
    let action = GitAction::Resolve {
        path: path.to_string(),
        side,
        check,
    };
    let mut commands = Vec::new();
    for command in plan(path, side, &stages) {
        commands.push(shown(&command));
        let output = match git_run(host, root, std::slice::from_ref(&command), limits).await {
            Ok(output) => output,
            Err(e) => return failure(commands, e),
        };
        if output.exit != Some(0) {
            return Ok(failed(host, root, &action, &output, commands).await);
        }
    }
    Ok(GitApplyResult::Done { commands })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_side_that_deleted_the_file_is_taken_by_deleting_it() {
        let ours = plan("a b", ResolveSide::Ours, &[1, 2, 3]);
        assert_eq!(ours[0], ["checkout", "-q", "--ours", "--", "a b"]);
        assert_eq!(ours[1], ["add", "--", "a b"]);
        let deleted = plan("a", ResolveSide::Ours, &[1, 3]);
        assert_eq!(deleted, [["rm", "-q", "--", "a"]]);
        let theirs = plan("a", ResolveSide::Theirs, &[1, 2]);
        assert_eq!(theirs, [["rm", "-q", "--", "a"]]);
        let marked = plan("-a", ResolveSide::Resolved, &[2, 3]);
        assert_eq!(marked, [["add", "-A", "--", "-a"]]);
    }
}
