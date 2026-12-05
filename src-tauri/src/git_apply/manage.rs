//! Branch, stash, tag and `.gitignore` management (GV.5). Planned like the GE.9 actions, with two
//! additions: a stash entry or HEAD is checked against what the window showed before Git acts on
//! it, and a branch delete that failed says whether it was for want of a merge.
use super::{
    FailReason, GitAction, GitApplyResult, MAX_PATH, MAX_SHOWN, MAX_TEXT, Msg, Result, args,
    check_name, check_paths, first_line,
};
use crate::{
    git_graph::check_hash,
    git_run::{GitHost, git_run, sh_run},
    remote_exec::{Failure, Limits, quote},
};
use std::{io::Write, path::Path, time::Duration};

const CHECK_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(10),
    max_output: 64 * 1024,
};
/// More than anyone keeps; a larger number is not an entry the list showed.
const MAX_STASH: u32 = 100_000;
const IGNORE_FILE: &str = ".gitignore";

/// `stash@{n}`, as Git names an entry of the stash list.
pub(crate) fn stash_name(index: u32) -> String {
    format!("stash@{{{index}}}")
}

fn check_stash(index: u32, hash: &str) -> Result<()> {
    if index >= MAX_STASH {
        return Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into());
    }
    check_hash(hash)
}

/// One `.gitignore` line. Git reads a line as it is, so only what would break the line is refused.
fn check_pattern(pattern: &str) -> Result<()> {
    if pattern.trim().is_empty()
        || pattern.len() > MAX_PATH
        || pattern.chars().any(char::is_control)
    {
        return Err(Msg::NATIVE_GIT_APPLY_IGNORE_PATTERN_IS_INVALID.into());
    }
    Ok(())
}

/// One command, since several would make several stash entries.
fn stash_paths(paths: &[String], include_untracked: bool) -> Result<Vec<Vec<String>>> {
    check_paths(paths)?;
    if paths
        .iter()
        .map(|path| quote(path).len() + 1)
        .sum::<usize>()
        > MAX_TEXT
    {
        return Err(Msg::NATIVE_GIT_APPLY_GIT_FILE_LIST_IS_INVALID.into());
    }
    let mut command = args(["stash", "push", "-q"]);
    if include_untracked {
        command.push("--include-untracked".into());
    }
    command.push("--".into());
    command.extend(paths.iter().cloned());
    Ok(vec![command])
}

/// The commands of the GV.5 actions. `IgnoreAdd` has none: `ignore_add` writes the file.
pub(super) fn plan(action: &GitAction) -> Result<Vec<Vec<String>>> {
    let named = |parts: &[&str], names: &[&String]| -> Result<Vec<Vec<String>>> {
        for name in names {
            check_name(name)?;
        }
        let mut command: Vec<String> = parts.iter().map(|part| part.to_string()).collect();
        command.push("--".into());
        command.extend(names.iter().map(|name| name.to_string()));
        Ok(vec![command])
    };
    match action {
        GitAction::BranchDelete { name, force } => {
            named(&["branch", if *force { "-D" } else { "-d" }], &[name])
        }
        GitAction::BranchRename { from, to } => named(&["branch", "-m"], &[from, to]),
        GitAction::TagDelete { name } => named(&["tag", "-d"], &[name]),
        GitAction::UndoCommit { head } => {
            check_hash(head)?;
            Ok(vec![args(["reset", "--soft", "-q", "HEAD~1", "--"])])
        }
        GitAction::StashApply { index, hash, pop } => {
            check_stash(*index, hash)?;
            let verb = if *pop { "pop" } else { "apply" };
            Ok(vec![vec![
                "stash".into(),
                verb.into(),
                "-q".into(),
                stash_name(*index),
            ]])
        }
        GitAction::StashDrop { index, hash } => {
            check_stash(*index, hash)?;
            Ok(vec![vec![
                "stash".into(),
                "drop".into(),
                "-q".into(),
                stash_name(*index),
            ]])
        }
        GitAction::StashPaths {
            paths,
            include_untracked,
        } => stash_paths(paths, *include_untracked),
        GitAction::IgnoreAdd { pattern } => check_pattern(pattern).map(|()| Vec::new()),
        _ => Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into()),
    }
}

/// The revision an action needs to still be the commit the window showed.
pub(super) fn expected(action: &GitAction) -> Option<(String, &str)> {
    match action {
        GitAction::UndoCommit { head } => Some(("HEAD".into(), head)),
        GitAction::StashApply { index, hash, .. } | GitAction::StashDrop { index, hash } => {
            Some((stash_name(*index), hash))
        }
        _ => None,
    }
}

pub(super) async fn points_at(
    host: &GitHost,
    root: &str,
    revision: &str,
    hash: &str,
) -> std::result::Result<bool, Failure> {
    let command = vec![
        "rev-parse".into(),
        "--verify".into(),
        "-q".into(),
        format!("{revision}^{{commit}}"),
    ];
    let output = git_run(host, root, &[command], CHECK_LIMITS).await?;
    Ok(output.exit == Some(0) && String::from_utf8_lossy(&output.stdout).trim() == hash)
}

/// Asked only after `branch -d` failed: whether HEAD lacks the branch's commits, by exit code
/// rather than by the words of Git's message.
pub(super) async fn unmerged(host: &GitHost, root: &str, name: &str) -> bool {
    let command = vec![
        "merge-base".into(),
        "--is-ancestor".into(),
        format!("refs/heads/{name}"),
        "HEAD".into(),
    ];
    git_run(host, root, &[command], CHECK_LIMITS)
        .await
        .is_ok_and(|output| output.exit == Some(1))
}

/// What to add to a `.gitignore` holding `existing` for `pattern` to be a line of it, or `None`
/// when it already is one. The file keeps its own line ending.
pub(super) fn ignore_addition(existing: &[u8], pattern: &str) -> Option<String> {
    let text = String::from_utf8_lossy(existing);
    if text.lines().any(|line| line == pattern) {
        return None;
    }
    let newline = if existing.windows(2).any(|pair| pair == b"\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut addition = String::new();
    if !existing.is_empty() && !existing.ends_with(b"\n") {
        addition.push_str(newline);
    }
    addition.push_str(pattern);
    addition.push_str(newline);
    Some(addition)
}

fn append_ignore(path: &Path, pattern: &str) -> std::io::Result<()> {
    let existing = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e),
    };
    let Some(addition) = ignore_addition(&existing, pattern) else {
        return Ok(());
    };
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(addition.as_bytes())
}

/// `ignore_addition` in `sh`, for a server or WSL.
pub(super) fn ignore_script(pattern: &str) -> String {
    format!(
        "p={pattern}\nf={IGNORE_FILE}\nr=$(printf '\\r')\n\
         if [ -f \"$f\" ] && grep -qxF -e \"$p\" -e \"$p$r\" \"$f\"; then exit 0; fi\n\
         e='\\n'\n\
         if [ -f \"$f\" ] && [ \"$(tr -dc '\\r' < \"$f\" | wc -c)\" -gt 0 ]; then e='\\r\\n'; fi\n\
         if [ -s \"$f\" ] && [ -n \"$(tail -c 1 \"$f\")\" ]; then printf \"$e\" >> \"$f\" || exit 1; fi\n\
         printf \"%s$e\" \"$p\" >> \"$f\"\n",
        pattern = quote(pattern),
    )
}

/// Adds `pattern` to the repository's root `.gitignore` unless it is already a line of it.
pub(super) async fn ignore_add(
    host: &GitHost,
    root: &str,
    pattern: &str,
) -> Result<GitApplyResult> {
    let shown: String = format!("echo {} >> {IGNORE_FILE}", quote(pattern))
        .chars()
        .take(MAX_SHOWN)
        .collect();
    let commands = vec![shown];
    let failed = |reason, detail: String| GitApplyResult::Failed {
        commands: commands.clone(),
        reason,
        detail,
    };
    if matches!(host, GitHost::Native(_)) {
        let path = Path::new(root).join(IGNORE_FILE);
        let pattern = pattern.to_string();
        let done = tokio::task::spawn_blocking(move || append_ignore(&path, &pattern))
            .await
            .map_err(|e| e.to_string())?;
        return Ok(match done {
            Ok(()) => GitApplyResult::Done { commands },
            Err(e) => failed(FailReason::Git, e.to_string()),
        });
    }
    let output = match sh_run(host, root, &ignore_script(pattern), CHECK_LIMITS).await {
        Ok(output) => output,
        Err(Failure::TimedOut) => return Ok(failed(FailReason::Timeout, String::new())),
        Err(Failure::TooLarge) => return Ok(failed(FailReason::TooLarge, String::new())),
        Err(Failure::Other(message)) => return Err(message),
    };
    Ok(if output.exit == Some(0) {
        GitApplyResult::Done { commands }
    } else {
        failed(FailReason::Git, first_line(&output.stderr))
    })
}

#[cfg(test)]
pub(super) mod tests;
