//! A merge, rebase, cherry-pick or revert that stopped part way (GV.6). `status --porcelain=v2`
//! does not say, so this looks for the file Git keeps for each in the repository's own folder,
//! found with `rev-parse --git-path` so a linked worktree reads its own and not the main one's.
use crate::{
    git_graph::log_command,
    git_run::{GitHost, args, git_run, sh_run},
    remote_exec::{Failure, Limits},
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path, time::Duration};

const LIMITS: Limits = Limits {
    timeout: Duration::from_secs(10),
    max_output: 64 * 1024,
};
/// What each operation leaves, in the order they are told apart. A rebase that stopped at a
/// commit also has `REBASE_HEAD`, the commit being applied.
const MARKS: [&str; 6] = [
    "MERGE_HEAD",
    "rebase-merge",
    "rebase-apply",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "REBASE_HEAD",
];
/// A rebase folder's own record: the branch, the commit it goes onto, and how far it is
/// (`msgnum`/`end` for the merge backend, `next`/`last` for the apply backend).
const REBASE_FILES: [&str; 6] = ["head-name", "onto", "msgnum", "end", "next", "last"];
const MAX_SUBJECT: usize = 60;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    Merge,
    Rebase,
    CherryPick,
    Revert,
}

impl Operation {
    /// The Git command that continues, skips or aborts it.
    pub fn verb(self) -> &'static str {
        match self {
            Self::Merge => "merge",
            Self::Rebase => "rebase",
            Self::CherryPick => "cherry-pick",
            Self::Revert => "revert",
        }
    }
}

#[derive(Serialize, Debug, PartialEq, Eq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub operation: Operation,
    /// The side conflict markers call HEAD: the current branch, or in a rebase the commit it is
    /// being rebased onto. Empty when it cannot be named.
    pub ours: String,
    /// What is being brought in: a branch name, or `<short hash> <subject>`. Empty when unknown.
    pub theirs: String,
    /// In a rebase, the branch being rebased.
    pub branch: Option<String>,
    /// In a rebase, the commit it is at and how many it applies.
    pub step: Option<[u32; 2]>,
}

/// The marks present, and a rebase folder's files, from `mark <name>` and `file <name> <value>`
/// lines. This PC's check writes the same lines as the `sh` one.
#[derive(Default, Debug, PartialEq, Eq)]
struct Found {
    marks: Vec<String>,
    files: BTreeMap<String, String>,
}

impl Found {
    fn has(&self, mark: &str) -> bool {
        self.marks.iter().any(|m| m == mark)
    }

    fn operation(&self) -> Option<Operation> {
        if self.has("rebase-merge") || self.has("rebase-apply") {
            Some(Operation::Rebase)
        } else if self.has("MERGE_HEAD") {
            Some(Operation::Merge)
        } else if self.has("CHERRY_PICK_HEAD") {
            Some(Operation::CherryPick)
        } else if self.has("REVERT_HEAD") {
            Some(Operation::Revert)
        } else {
            None
        }
    }

    fn file(&self, name: &str) -> Option<&str> {
        self.files
            .get(name)
            .map(String::as_str)
            .filter(|v| !v.is_empty())
    }

    fn step(&self) -> Option<[u32; 2]> {
        let number = |name| self.file(name).and_then(|v| v.parse().ok());
        let at = number("msgnum").or_else(|| number("next"))?;
        let of = number("end").or_else(|| number("last"))?;
        Some([at, of])
    }
}

fn parse_found(text: &str) -> Found {
    let mut found = Found::default();
    for line in text.lines() {
        if let Some(mark) = line.strip_prefix("mark ") {
            found.marks.push(mark.trim_end().to_string());
        } else if let Some(rest) = line.strip_prefix("file ")
            && let Some((name, value)) = rest.split_once(' ')
        {
            found
                .files
                .insert(name.into(), value.trim_end().to_string());
        }
    }
    found
}

fn git_path_command() -> Vec<String> {
    let mut command = args(["rev-parse"]);
    for mark in MARKS {
        command.extend(["--git-path".to_string(), mark.to_string()]);
    }
    command
}

/// The `sh` side, for a server or WSL. A file's first line only, which is all any of them has.
fn found_script() -> String {
    format!(
        "for n in {marks}; do\n\
         p=$(LC_ALL=C git rev-parse --git-path \"$n\") || exit $?\n\
         [ -e \"$p\" ] || continue\n\
         printf 'mark %s\\n' \"$n\"\n\
         case $n in rebase-*) for f in {files}; do\n\
         if [ -f \"$p/$f\" ]; then printf 'file %s %s\\n' \"$f\" \"$(head -n 1 \"$p/$f\")\"; fi\n\
         done ;; esac\n\
         done\n",
        marks = MARKS.join(" "),
        files = REBASE_FILES.join(" "),
    )
}

async fn found_native(host: &GitHost, root: &str) -> Result<Found, Failure> {
    let output = git_run(host, root, &[git_path_command()], LIMITS).await?;
    let text = String::from_utf8_lossy(&output.stdout);
    let paths: Vec<&str> = text.lines().map(|l| l.trim_end_matches('\r')).collect();
    if output.exit != Some(0) || paths.len() != MARKS.len() {
        return Ok(Found::default());
    }
    let mut lines = String::new();
    for (mark, path) in MARKS.iter().zip(paths) {
        let full = Path::new(root).join(path);
        if tokio::fs::symlink_metadata(&full).await.is_err() {
            continue;
        }
        lines.push_str(&format!("mark {mark}\n"));
        if !mark.starts_with("rebase-") {
            continue;
        }
        for name in REBASE_FILES {
            if let Ok(value) = tokio::fs::read_to_string(full.join(name)).await {
                let first = value.lines().next().unwrap_or_default();
                lines.push_str(&format!("file {name} {first}\n"));
            }
        }
    }
    Ok(parse_found(&lines))
}

async fn found(host: &GitHost, root: &str) -> Result<Found, Failure> {
    if matches!(host, GitHost::Native(_)) {
        return found_native(host, root).await;
    }
    let output = sh_run(host, root, &found_script(), LIMITS).await?;
    if output.exit != Some(0) {
        return Ok(Found::default());
    }
    Ok(parse_found(&String::from_utf8_lossy(&output.stdout)))
}

/// Only which operation is in progress, without naming its sides.
pub async fn operation(host: &GitHost, root: &str) -> Result<Option<Operation>, Failure> {
    Ok(found(host, root).await?.operation())
}

fn clip(text: &str) -> String {
    let line = text.lines().next().unwrap_or_default().trim();
    let mut clipped: String = line
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_SUBJECT)
        .collect();
    if line.chars().count() > MAX_SUBJECT {
        clipped.push('…');
    }
    clipped
}

/// A branch or tag at `commit`, else nothing.
fn ref_at(commit: &str) -> Vec<String> {
    let mut command = args([
        "for-each-ref",
        "--count=1",
        "--format=%(refname:short)",
        "--points-at",
    ]);
    command.extend([
        commit.to_string(),
        "refs/heads".into(),
        "refs/remotes".into(),
    ]);
    command
}

fn short_line(commit: &str, subject: bool) -> Vec<String> {
    let mut command = log_command();
    command.extend([
        "-1".to_string(),
        if subject {
            "--format=%h %s"
        } else {
            "--format=%h"
        }
        .to_string(),
        commit.to_string(),
        "--".to_string(),
    ]);
    command
}

/// Each command's output, or nothing at all when one failed: a name is a nicety.
async fn outputs(host: &GitHost, root: &str, commands: &[Vec<String>]) -> Vec<String> {
    match git_run(host, root, commands, LIMITS).await {
        Ok(output) if output.exit == Some(0) => output
            .stdout
            .split(|b| *b == 0)
            .map(|part| clip(&String::from_utf8_lossy(part)))
            .collect(),
        _ => Vec::new(),
    }
}

/// The current branch, or HEAD's short hash when it is detached.
fn current_commands() -> [Vec<String>; 2] {
    [
        args(["rev-parse", "--abbrev-ref", "HEAD"]),
        short_line("HEAD", false),
    ]
}

fn current_name(parts: &[String]) -> String {
    match parts {
        [branch, ..] if !branch.is_empty() && branch != "HEAD" => branch.clone(),
        [_, short, ..] => short.clone(),
        _ => String::new(),
    }
}

/// The operation in progress with names for its two sides, or `None` when there is none.
pub async fn query(host: &GitHost, root: &str) -> Result<Option<Progress>, Failure> {
    let found = found(host, root).await?;
    let Some(operation) = found.operation() else {
        return Ok(None);
    };
    let mut progress = Progress {
        operation,
        ours: String::new(),
        theirs: String::new(),
        branch: None,
        step: None,
    };
    match operation {
        Operation::Merge => {
            let mut commands = current_commands().to_vec();
            commands.extend([ref_at("MERGE_HEAD"), short_line("MERGE_HEAD", false)]);
            let parts = outputs(host, root, &commands).await;
            progress.ours = current_name(&parts);
            progress.theirs = parts
                .get(2..)
                .unwrap_or_default()
                .iter()
                .find(|p| !p.is_empty())
                .cloned()
                .unwrap_or_default();
        }
        Operation::CherryPick | Operation::Revert => {
            let head = if operation == Operation::Revert {
                "REVERT_HEAD"
            } else {
                "CHERRY_PICK_HEAD"
            };
            let mut commands = current_commands().to_vec();
            commands.push(short_line(head, true));
            let parts = outputs(host, root, &commands).await;
            progress.ours = current_name(&parts);
            progress.theirs = parts.get(2).cloned().unwrap_or_default();
        }
        Operation::Rebase => {
            progress.branch = found
                .file("head-name")
                .map(|name| name.strip_prefix("refs/heads/").unwrap_or(name).to_string());
            progress.step = found.step();
            let onto = found
                .file("onto")
                .filter(|onto| crate::git_graph::check_hash(onto).is_ok());
            if let Some(onto) = onto {
                let parts = outputs(host, root, &[ref_at(onto), short_line(onto, false)]).await;
                progress.ours = parts
                    .iter()
                    .find(|p| !p.is_empty())
                    .cloned()
                    .unwrap_or_default();
            }
            if found.has("REBASE_HEAD") {
                let parts = outputs(host, root, &[short_line("REBASE_HEAD", true)]).await;
                progress.theirs = parts.into_iter().next().unwrap_or_default();
            }
        }
    }
    Ok(Some(progress))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_marks_and_a_rebase_folders_record() {
        let found = parse_found(
            "mark rebase-merge\nfile head-name refs/heads/feat x\nfile onto abc\n\
             file msgnum 2\nfile end 5\nmark REBASE_HEAD\n",
        );
        assert_eq!(found.operation(), Some(Operation::Rebase));
        assert_eq!(found.file("head-name"), Some("refs/heads/feat x"));
        assert_eq!(found.step(), Some([2, 5]));
        assert!(found.has("REBASE_HEAD"));
        let apply = parse_found("mark rebase-apply\nfile next 1\nfile last 3\n");
        assert_eq!(apply.step(), Some([1, 3]));
        assert_eq!(parse_found("").operation(), None);
        assert_eq!(
            parse_found("mark CHERRY_PICK_HEAD\n").operation(),
            Some(Operation::CherryPick)
        );
        assert_eq!(
            parse_found("mark REVERT_HEAD\n").operation(),
            Some(Operation::Revert)
        );
        // A rebase that stops on a merge it replays has both; the rebase is what to continue.
        assert_eq!(
            parse_found("mark MERGE_HEAD\nmark rebase-merge\n").operation(),
            Some(Operation::Rebase)
        );
    }

    #[test]
    fn the_script_asks_git_for_each_path() {
        let script = found_script();
        assert!(script.contains("for n in MERGE_HEAD rebase-merge rebase-apply"));
        assert!(script.contains("git rev-parse --git-path \"$n\""));
        assert_eq!(git_path_command().len(), 1 + 2 * MARKS.len());
    }

    #[test]
    fn a_name_is_one_short_plain_line() {
        assert_eq!(clip("abc1234 제목\nmore"), "abc1234 제목");
        assert_eq!(clip(&"x".repeat(70)).chars().count(), MAX_SUBJECT + 1);
        assert_eq!(current_name(&["main".into(), "abc".into()]), "main");
        assert_eq!(current_name(&["HEAD".into(), "abc".into()]), "abc");
        assert_eq!(current_name(&[]), "");
    }
}
