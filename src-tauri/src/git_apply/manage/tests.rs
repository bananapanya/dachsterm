use super::super::tests::{WriteFile, done, has_git, head, listed, native_repo};
use super::*;
use crate::git_diff::Change;

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

const HASH: &str = "0123456789abcdef0123456789abcdef01234567";

#[test]
fn reads_each_management_action_from_the_window() {
    let read = |text: &str| serde_json::from_str::<GitAction>(text).unwrap();
    assert_eq!(
        read(r#"{"kind":"branchDelete","name":"x","force":false}"#),
        GitAction::BranchDelete {
            name: "x".into(),
            force: false
        }
    );
    assert_eq!(
        read(r#"{"kind":"branchRename","from":"a","to":"b"}"#),
        GitAction::BranchRename {
            from: "a".into(),
            to: "b".into()
        }
    );
    assert_eq!(
        read(&format!(
            r#"{{"kind":"stashApply","index":2,"hash":"{HASH}","pop":true}}"#
        )),
        GitAction::StashApply {
            index: 2,
            hash: HASH.into(),
            pop: true
        }
    );
    assert_eq!(
        read(r#"{"kind":"stashPaths","paths":["a"],"includeUntracked":true}"#),
        GitAction::StashPaths {
            paths: names(&["a"]),
            include_untracked: true
        }
    );
    assert_eq!(
        read(r#"{"kind":"ignoreAdd","pattern":"*.log"}"#),
        GitAction::IgnoreAdd {
            pattern: "*.log".into()
        }
    );
    assert_eq!(
        read(&format!(r#"{{"kind":"undoCommit","head":"{HASH}"}}"#)),
        GitAction::UndoCommit { head: HASH.into() }
    );
}

#[test]
fn names_come_after_the_separator_and_cannot_be_options() {
    let plan_of = |action| super::super::plan(&action);
    assert_eq!(
        plan_of(GitAction::BranchDelete {
            name: "feat/기능".into(),
            force: false
        })
        .unwrap(),
        vec![args(["branch", "-d", "--", "feat/기능"])]
    );
    assert_eq!(
        plan_of(GitAction::BranchDelete {
            name: "x".into(),
            force: true
        })
        .unwrap(),
        vec![args(["branch", "-D", "--", "x"])]
    );
    assert_eq!(
        plan_of(GitAction::BranchRename {
            from: "a".into(),
            to: "b/c".into()
        })
        .unwrap(),
        vec![args(["branch", "-m", "--", "a", "b/c"])]
    );
    assert_eq!(
        plan_of(GitAction::TagDelete { name: "v1".into() }).unwrap(),
        vec![args(["tag", "-d", "--", "v1"])]
    );
    for bad in ["", "-D", "--force", "a b", "a\nb"] {
        let delete = GitAction::BranchDelete {
            name: bad.into(),
            force: false,
        };
        assert!(plan_of(delete).is_err(), "{bad:?}");
        let rename = GitAction::BranchRename {
            from: "a".into(),
            to: bad.into(),
        };
        assert!(plan_of(rename).is_err(), "{bad:?}");
        assert!(plan_of(GitAction::TagDelete { name: bad.into() }).is_err());
    }
}

#[test]
fn stash_entries_and_head_are_named_by_index_and_checked_by_hash() {
    let plan_of = |action| super::super::plan(&action);
    let apply = |index, hash: &str, pop| GitAction::StashApply {
        index,
        hash: hash.into(),
        pop,
    };
    assert_eq!(
        plan_of(apply(3, HASH, false)).unwrap(),
        vec![args(["stash", "apply", "-q", "stash@{3}"])]
    );
    assert_eq!(
        plan_of(apply(0, HASH, true)).unwrap(),
        vec![args(["stash", "pop", "-q", "stash@{0}"])]
    );
    let drop = GitAction::StashDrop {
        index: 1,
        hash: HASH.into(),
    };
    assert_eq!(
        plan_of(drop.clone()).unwrap(),
        vec![args(["stash", "drop", "-q", "stash@{1}"])]
    );
    assert_eq!(expected(&drop), Some(("stash@{1}".into(), HASH)));
    assert!(plan_of(apply(0, "HEAD", false)).is_err());
    assert!(plan_of(apply(0, &HASH.to_uppercase(), false)).is_err());
    assert!(plan_of(apply(MAX_STASH, HASH, false)).is_err());
    let undo = GitAction::UndoCommit { head: HASH.into() };
    assert_eq!(
        plan_of(undo.clone()).unwrap(),
        vec![args(["reset", "--soft", "-q", "HEAD~1", "--"])]
    );
    assert_eq!(expected(&undo), Some(("HEAD".into(), HASH)));
    assert!(plan_of(GitAction::UndoCommit { head: "x".into() }).is_err());
    assert_eq!(expected(&GitAction::StashPop), None);
}

#[test]
fn a_file_stash_is_one_command_with_literal_paths() {
    let plan_of = |paths: &[&str], include_untracked| {
        super::super::plan(&GitAction::StashPaths {
            paths: names(paths),
            include_untracked,
        })
    };
    assert_eq!(
        plan_of(&["-a.txt", "[x].txt"], false).unwrap(),
        vec![args(["stash", "push", "-q", "--", "-a.txt", "[x].txt"])]
    );
    assert_eq!(
        plan_of(&["n.txt"], true).unwrap(),
        vec![args([
            "stash",
            "push",
            "-q",
            "--include-untracked",
            "--",
            "n.txt"
        ])]
    );
    assert!(plan_of(&[], false).is_err());
    assert!(plan_of(&["../x"], false).is_err());
    let long = "x".repeat(MAX_PATH);
    let many: Vec<&str> = (0..8).map(|_| long.as_str()).collect();
    assert!(
        plan_of(&many, false).is_err(),
        "would not fit one command line"
    );
}

#[test]
fn an_ignore_line_cannot_break_the_file() {
    let plan_of = |pattern: &str| {
        super::super::plan(&GitAction::IgnoreAdd {
            pattern: pattern.into(),
        })
    };
    assert_eq!(
        plan_of("/build/out.log").unwrap(),
        Vec::<Vec<String>>::new()
    );
    assert!(plan_of("\\#notes").is_ok());
    for bad in ["", "  ", "a\nb", "a\rb", "a\0b"] {
        assert!(plan_of(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn an_ignore_line_is_added_once_with_the_files_own_line_ending() {
    assert_eq!(ignore_addition(b"", "*.log").as_deref(), Some("*.log\n"));
    assert_eq!(ignore_addition(b"a\n", "*.log").as_deref(), Some("*.log\n"));
    assert_eq!(ignore_addition(b"a", "*.log").as_deref(), Some("\n*.log\n"));
    assert_eq!(
        ignore_addition(b"a\r\nb", "*.log").as_deref(),
        Some("\r\n*.log\r\n")
    );
    assert_eq!(ignore_addition(b"x\n*.log\n", "*.log"), None);
    assert_eq!(ignore_addition(b"x\r\n*.log\r\n", "*.log"), None);
    // A longer line holding the pattern is another pattern.
    assert!(ignore_addition(b"a/*.log\n", "*.log").is_some());
}

/// The script a server or WSL runs, against a POSIX `sh` here; skipped where there is none.
#[test]
fn the_ignore_script_does_what_the_native_append_does() {
    let folder = std::env::temp_dir().join(format!("dachsterm-ignore-{} it's", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let file = folder.join(IGNORE_FILE);
    let run = |pattern: &str| {
        std::process::Command::new("sh")
            .current_dir(&folder)
            .args(["-c", &ignore_script(pattern)])
            .output()
    };
    let cases: [(&[u8], &str, &[u8]); 4] = [
        (b"a", "$(x) 'q'", b"a\n$(x) 'q'\n"),
        (b"a\r\nb", "*.log", b"a\r\nb\r\n*.log\r\n"),
        (b"*.log\r\n", "*.log", b"*.log\r\n"),
        (b"", "-e", b"-e\n"),
    ];
    for (before, pattern, after) in cases {
        std::fs::write(&file, before).unwrap();
        let Ok(output) = run(pattern) else {
            std::fs::remove_dir_all(&folder).unwrap();
            return;
        };
        assert!(output.status.success(), "{output:?}");
        assert_eq!(std::fs::read(&file).unwrap(), after, "{pattern:?}");
    }
    std::fs::remove_file(&file).unwrap();
    run("new").unwrap();
    assert_eq!(std::fs::read(&file).unwrap(), b"new\n");
    std::fs::remove_dir_all(&folder).unwrap();
}

async fn failed(host: &GitHost, root: &str, action: GitAction) -> FailReason {
    match super::super::apply(host, root, &action).await.unwrap() {
        GitApplyResult::Failed { reason, .. } => reason,
        other => panic!("{action:?}: {other:?}"),
    }
}

async fn branches(host: &GitHost, root: &str) -> Vec<String> {
    let refs = crate::git_diff::refs(host, root).await.unwrap().refs;
    refs.into_iter()
        .filter_map(|r| r.strip_prefix("refs/heads/").map(str::to_string))
        .collect()
}

async fn stash_list(host: &GitHost, root: &str) -> Vec<(u32, String, String)> {
    let list = crate::git_lists::stashes(host, root).await.unwrap();
    list.stashes
        .into_iter()
        .map(|entry| (entry.index, entry.hash, entry.subject))
        .collect()
}

/// Every GV.5 action against one real repository that has at least one commit, each result read
/// back through the app's own queries.
pub(in crate::git_apply) async fn manage_scenario(
    host: &GitHost,
    root: &str,
    write: WriteFile<'_>,
) {
    use Change::*;
    let entry = |path: &str, index, worktree| (path.to_string(), index, worktree);
    write("base.txt", "base\n");
    write("keep.txt", "keep\n");
    done(host, root, GitAction::Stage { paths: None }).await;
    done(
        host,
        root,
        GitAction::Commit {
            message: "gv5 base".into(),
            amend: false,
        },
    )
    .await;
    assert!(listed(host, root).await.is_empty());
    let main = head(host, root).await.0.unwrap();

    // Rename, then a delete without force stops at the unmerged commit and `-D` goes on.
    let branch = |name: &str| GitAction::BranchCreate { name: name.into() };
    let checkout = |name: &str| GitAction::Checkout {
        branch: name.into(),
    };
    done(host, root, branch("gv5/a")).await;
    write("feat.txt", "f\n");
    done(host, root, GitAction::Stage { paths: None }).await;
    done(
        host,
        root,
        GitAction::Commit {
            message: "on feat".into(),
            amend: false,
        },
    )
    .await;
    done(host, root, checkout(&main)).await;
    let rename = GitAction::BranchRename {
        from: "gv5/a".into(),
        to: "gv5/b".into(),
    };
    assert_eq!(
        done(host, root, rename).await,
        ["git branch -m -- gv5/a gv5/b"]
    );
    let found = branches(host, root).await;
    assert!(found.contains(&"gv5/b".to_string()) && !found.contains(&"gv5/a".to_string()));
    let delete = |force| GitAction::BranchDelete {
        name: "gv5/b".into(),
        force,
    };
    assert_eq!(
        failed(host, root, delete(false)).await,
        FailReason::NotMerged
    );
    assert!(branches(host, root).await.contains(&"gv5/b".to_string()));
    done(host, root, delete(true)).await;
    assert!(!branches(host, root).await.contains(&"gv5/b".to_string()));
    // A merged branch goes with `-d`, and the current one is refused by Git, not as unmerged.
    done(host, root, branch("gv5/merged")).await;
    done(host, root, checkout(&main)).await;
    done(
        host,
        root,
        GitAction::BranchDelete {
            name: "gv5/merged".into(),
            force: false,
        },
    )
    .await;
    let current = GitAction::BranchDelete {
        name: main.clone(),
        force: false,
    };
    assert_eq!(failed(host, root, current).await, FailReason::Git);

    // Tags.
    done(
        host,
        root,
        GitAction::Tag {
            name: "gv5-tag".into(),
            message: String::new(),
        },
    )
    .await;
    let tags = crate::git_lists::tags(host, root).await.unwrap().tags;
    assert!(tags.contains(&"gv5-tag".to_string()));
    done(
        host,
        root,
        GitAction::TagDelete {
            name: "gv5-tag".into(),
        },
    )
    .await;
    let tags = crate::git_lists::tags(host, root).await.unwrap().tags;
    assert!(!tags.contains(&"gv5-tag".to_string()));

    // Two stash entries, newest first. An index whose entry changed is not touched.
    let stash = |message: &str| GitAction::StashPush {
        message: message.into(),
        include_untracked: false,
    };
    write("base.txt", "one\n");
    done(host, root, stash("하나")).await;
    write("base.txt", "two\n");
    done(host, root, stash("둘")).await;
    let list = stash_list(host, root).await;
    assert_eq!(list.len(), 2);
    assert_eq!((list[0].0, list[1].0), (0, 1));
    assert!(list[0].2.ends_with(": 둘"), "{}", list[0].2);
    assert!(list[1].2.ends_with(": 하나"), "{}", list[1].2);
    let (older, newer) = (list[1].1.clone(), list[0].1.clone());
    let apply = |index, hash: &str, pop| GitAction::StashApply {
        index,
        hash: hash.into(),
        pop,
    };
    assert_eq!(
        failed(host, root, apply(1, &newer, false)).await,
        FailReason::Changed
    );
    assert!(listed(host, root).await.is_empty());
    done(host, root, apply(1, &older, false)).await;
    assert_eq!(
        listed(host, root).await,
        vec![entry("base.txt", None, Some(Modified))]
    );
    assert_eq!(
        stash_list(host, root).await.len(),
        2,
        "apply keeps the entry"
    );
    let discard = || GitAction::Discard {
        paths: vec!["base.txt".into()],
        untracked: Vec::new(),
    };
    done(host, root, discard()).await;
    done(host, root, apply(0, &newer, true)).await;
    assert_eq!(stash_list(host, root).await.len(), 1, "pop takes the entry");
    done(host, root, discard()).await;
    let drop = |hash: &str| GitAction::StashDrop {
        index: 0,
        hash: hash.into(),
    };
    assert_eq!(failed(host, root, drop(&newer)).await, FailReason::Changed);
    done(host, root, drop(&older)).await;
    assert!(stash_list(host, root).await.is_empty());

    // One file at a time, an untracked one only when asked.
    write("base.txt", "three\n");
    write("keep.txt", "changed\n");
    write("[n].txt", "n\n");
    let only = |paths: &[&str], include_untracked| GitAction::StashPaths {
        paths: names(paths),
        include_untracked,
    };
    done(host, root, only(&["base.txt"], false)).await;
    assert_eq!(
        listed(host, root).await,
        vec![
            entry("[n].txt", None, Some(Untracked)),
            entry("keep.txt", None, Some(Modified))
        ]
    );
    done(host, root, only(&["[n].txt"], true)).await;
    assert_eq!(
        listed(host, root).await,
        vec![entry("keep.txt", None, Some(Modified))]
    );
    assert_eq!(stash_list(host, root).await.len(), 2);
    done(host, root, discard_all(&["keep.txt"])).await;

    // Undo the last commit: its changes go back to the index, unless HEAD moved meanwhile.
    write("undo.txt", "u\n");
    done(host, root, GitAction::Stage { paths: None }).await;
    done(
        host,
        root,
        GitAction::Commit {
            message: "to undo".into(),
            amend: false,
        },
    )
    .await;
    let before = head(host, root).await.1.unwrap();
    assert_eq!(
        failed(host, root, GitAction::UndoCommit { head: HASH.into() }).await,
        FailReason::Changed
    );
    done(
        host,
        root,
        GitAction::UndoCommit {
            head: before.clone(),
        },
    )
    .await;
    assert_ne!(head(host, root).await.1.unwrap(), before);
    assert_eq!(
        listed(host, root).await,
        vec![entry("undo.txt", Some(Added), None)]
    );
    done(host, root, GitAction::Unstage { paths: None }).await;

    // `.gitignore`: the pattern hides the file, and a second time adds nothing new to list.
    write("x.log", "l\n");
    let ignore = || GitAction::IgnoreAdd {
        pattern: "*.log".into(),
    };
    done(host, root, ignore()).await;
    done(host, root, ignore()).await;
    assert_eq!(
        listed(host, root).await,
        vec![
            entry(".gitignore", None, Some(Untracked)),
            entry("undo.txt", None, Some(Untracked))
        ]
    );
}

fn discard_all(paths: &[&str]) -> GitAction {
    GitAction::Discard {
        paths: names(paths),
        untracked: Vec::new(),
    }
}

#[tokio::test]
async fn every_management_action_on_a_real_repository_of_this_pc() {
    if !has_git() {
        return;
    }
    let (host, repo, root) = native_repo("manage");
    let write = |name: &str, content: &str| std::fs::write(repo.join(name), content).unwrap();
    manage_scenario(&host, &root, &write).await;
    assert_eq!(
        std::fs::read_to_string(repo.join(IGNORE_FILE)).unwrap(),
        "*.log\n"
    );
    std::fs::remove_dir_all(&repo).unwrap();
}
