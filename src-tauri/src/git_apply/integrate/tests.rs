use super::super::tests::{WriteFile, done, has_git, head, native_repo};
use super::super::{ResolveSide, apply, plan as plan_all};
use super::*;
use crate::git_status::{progress, view};

const A: &str = "0123456789abcdef0123456789abcdef01234567";
const B: &str = "89abcdef0123456789abcdef0123456789abcdef";
const LIMITS: Limits = Limits {
    timeout: Duration::from_secs(30),
    max_output: 1024 * 1024,
};

#[test]
fn reads_each_action_from_the_window() {
    let read = |text: &str| serde_json::from_str::<GitAction>(text).unwrap();
    assert_eq!(
        read(&format!(
            r#"{{"kind":"merge","name":"refs/heads/x","head":"{A}"}}"#
        )),
        GitAction::Merge {
            name: "refs/heads/x".into(),
            head: A.into()
        }
    );
    assert_eq!(
        read(r#"{"kind":"sequence","operation":"cherryPick","step":"abort","message":""}"#),
        GitAction::Sequence {
            operation: Operation::CherryPick,
            step: SequenceStep::Abort,
            message: String::new()
        }
    );
    assert_eq!(
        read(r#"{"kind":"resolve","path":"a","side":"theirs","check":false}"#),
        GitAction::Resolve {
            path: "a".into(),
            side: ResolveSide::Theirs,
            check: false
        }
    );
    assert_eq!(
        read(&format!(
            r#"{{"kind":"branchAt","name":"n","commit":"{A}","checkout":true}}"#
        )),
        GitAction::BranchAt {
            name: "n".into(),
            commit: A.into(),
            checkout: true
        }
    );
}

#[test]
fn commands_never_wait_for_an_editor_and_take_no_options_from_names() {
    let plan_of = |action| plan_all(&action).unwrap();
    let merge = plan_of(GitAction::Merge {
        name: "refs/remotes/origin/feat".into(),
        head: A.into(),
    });
    assert_eq!(
        merge,
        [[MAGIC, "merge", "--no-edit", "refs/remotes/origin/feat"]]
    );
    let revert = plan_of(GitAction::Revert {
        commit: B.into(),
        head: A.into(),
        message: String::new(),
    });
    assert_eq!(revert, [[MAGIC, "revert", "--no-edit", B]]);
    let revert = plan_of(GitAction::Revert {
        commit: B.into(),
        head: A.into(),
        message: "되돌림".into(),
    });
    assert_eq!(revert[0], [MAGIC, "revert", "--no-commit", B]);
    assert_eq!(revert[1], [MAGIC, "commit", "-q", "-m", "되돌림"]);
    let checkout = plan_of(GitAction::CheckoutCommit { commit: A.into() });
    assert_eq!(checkout, [[MAGIC, "checkout", "-q", "--detach", A, "--"]]);
    let branch = plan_of(GitAction::BranchAt {
        name: "n".into(),
        commit: A.into(),
        checkout: false,
    });
    assert_eq!(branch, [["branch", "--", "n", A]]);
    let step = |operation, step, message: &str| {
        plan_all(&GitAction::Sequence {
            operation,
            step,
            message: message.into(),
        })
    };
    use SequenceStep::*;
    assert_eq!(
        step(Operation::Rebase, Continue, "ignored").unwrap(),
        [[MAGIC, "rebase", "--continue"]]
    );
    assert_eq!(
        step(Operation::Merge, Continue, "msg").unwrap(),
        [[MAGIC, "commit", "-q", "-m", "msg"]]
    );
    assert_eq!(
        step(Operation::CherryPick, Abort, "").unwrap(),
        [[MAGIC, "cherry-pick", "--abort"]]
    );
    assert_eq!(
        step(Operation::Revert, Skip, "").unwrap(),
        [[MAGIC, "revert", "--skip"]]
    );
    assert!(step(Operation::Merge, Skip, "").is_err());

    let refused = [
        GitAction::Merge {
            name: "--abort".into(),
            head: A.into(),
        },
        GitAction::Merge {
            name: "feat".into(),
            head: A.into(),
        },
        GitAction::Rebase {
            onto: "refs/tags/v1".into(),
            head: A.into(),
        },
        GitAction::Rebase {
            onto: "refs/heads/-i".into(),
            head: A.into(),
        },
        GitAction::CherryPick {
            commit: "HEAD~1".into(),
            head: A.into(),
        },
        GitAction::Revert {
            commit: A.into(),
            head: "--x".into(),
            message: String::new(),
        },
        GitAction::CheckoutCommit {
            commit: "-b".into(),
        },
        GitAction::BranchAt {
            name: "-f".into(),
            commit: A.into(),
            checkout: true,
        },
        GitAction::Resolve {
            path: "../out".into(),
            side: ResolveSide::Ours,
            check: true,
        },
    ];
    for action in refused {
        assert!(plan_all(&action).is_err(), "{action:?}");
    }
}

const MAGIC: &str = "--no-literal-pathspecs";

async fn git_out(host: &GitHost, root: &str, command: &[&str]) -> String {
    let command: Vec<String> = command.iter().map(|part| part.to_string()).collect();
    let output = git_run(host, root, std::slice::from_ref(&command), LIMITS)
        .await
        .unwrap();
    assert_eq!(
        output.exit,
        Some(0),
        "{command:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

async fn commit(host: &GitHost, root: &str, message: &str) -> String {
    done(host, root, GitAction::Stage { paths: None }).await;
    let commit = GitAction::Commit {
        message: message.into(),
        amend: false,
    };
    done(host, root, commit).await;
    git_out(host, root, &["rev-parse", "HEAD"]).await
}

async fn result(host: &GitHost, root: &str, action: GitAction) -> GitApplyResult {
    apply(host, root, &action).await.unwrap()
}

async fn paused(host: &GitHost, root: &str, action: GitAction) -> (Operation, u32) {
    match result(host, root, action.clone()).await {
        GitApplyResult::Paused {
            operation,
            conflicts,
            ..
        } => (operation, conflicts),
        other => panic!("{action:?}: {other:?}"),
    }
}

async fn failed_for(host: &GitHost, root: &str, action: GitAction) -> FailReason {
    match result(host, root, action.clone()).await {
        GitApplyResult::Failed { reason, .. } => reason,
        other => panic!("{action:?}: {other:?}"),
    }
}

fn branch_at(name: &str, commit: &str) -> GitAction {
    GitAction::BranchAt {
        name: name.into(),
        commit: commit.into(),
        checkout: true,
    }
}

fn checkout(branch: &str) -> GitAction {
    GitAction::Checkout {
        branch: branch.into(),
    }
}

fn step(operation: Operation, step: SequenceStep) -> GitAction {
    GitAction::Sequence {
        operation,
        step,
        message: String::new(),
    }
}

fn resolve(path: &str, side: ResolveSide, check: bool) -> GitAction {
    GitAction::Resolve {
        path: path.into(),
        side,
        check,
    }
}

async fn conflict_codes(host: &GitHost, root: &str) -> Vec<(String, Option<String>)> {
    let view::GitViewResult::Repo { entries, .. } = view::query(host, root).await.unwrap() else {
        panic!("not a repository");
    };
    entries
        .into_iter()
        .filter(|entry| entry.conflict.is_some())
        .map(|entry| (entry.path, entry.conflict))
        .collect()
}

/// Three lines, the middle one `middle`.
fn lines(middle: &str) -> String {
    format!("a\n{middle}\nc\n")
}

/// Every GV.6 and GV.8 action against one real repository: merges, a rebase continued and one
/// aborted, cherry-picks and reverts with their conflicts, and taking sides. The repository's
/// editor would wait half a minute, so a command that opened it would not finish in time.
pub(in crate::git_apply) async fn integrate_scenario(
    host: &GitHost,
    root: &str,
    write: WriteFile<'_>,
) {
    use SequenceStep::*;
    git_out(host, root, &["config", "core.editor", "sleep 30"]).await;
    write("f.txt", &lines("b"));
    write("other.txt", "o\n");
    let base = commit(host, root, "gv6 base").await;
    done(host, root, branch_at("gv6/main", &base)).await;

    // A fast-forward, then a merge commit made without asking for a message.
    done(host, root, branch_at("gv6/ff", &base)).await;
    write("ff.txt", "ff\n");
    let ff = commit(host, root, "ff").await;
    done(host, root, checkout("gv6/main")).await;
    let merge = |name: &str, head: &str| GitAction::Merge {
        name: format!("refs/heads/{name}"),
        head: head.into(),
    };
    let shown = done(host, root, merge("gv6/ff", &base)).await;
    assert_eq!(shown, ["git merge --no-edit gv6/ff"]);
    assert_eq!(head(host, root).await.1.as_deref(), Some(ff.as_str()));
    done(host, root, branch_at("gv6/side", &ff)).await;
    write("side.txt", "s\n");
    commit(host, root, "side").await;
    done(host, root, checkout("gv6/main")).await;
    write("main.txt", "m\n");
    let main = commit(host, root, "main").await;
    let done_merge = tokio::time::timeout(
        Duration::from_secs(20),
        done(host, root, merge("gv6/side", &main)),
    );
    done_merge.await.expect("the merge waited for an editor");
    assert_eq!(
        git_out(host, root, &["log", "-1", "--format=%P %s"])
            .await
            .split(' ')
            .filter(|part| part.len() == 40)
            .count(),
        2
    );
    let main = git_out(host, root, &["rev-parse", "HEAD"]).await;
    let merged = main.clone();
    assert_eq!(
        failed_for(host, root, merge("gv6/side", &base)).await,
        FailReason::Changed
    );

    // A merge that conflicts stops with the merge in progress and both sides named.
    done(host, root, branch_at("gv6/c1", &main)).await;
    write("f.txt", &lines("C1"));
    commit(host, root, "c1").await;
    done(host, root, checkout("gv6/main")).await;
    write("f.txt", &lines("MAIN"));
    let main = commit(host, root, "main f").await;
    let main_f = main.clone();
    assert_eq!(
        paused(host, root, merge("gv6/c1", &main)).await,
        (Operation::Merge, 1)
    );
    let line = progress::query(host, root).await.unwrap().unwrap();
    assert_eq!(
        (line.operation, line.ours.as_str(), line.theirs.as_str()),
        (Operation::Merge, "gv6/main", "gv6/c1")
    );
    assert_eq!(
        conflict_codes(host, root).await,
        [("f.txt".to_string(), Some("UU".to_string()))]
    );
    assert_eq!(
        failed_for(host, root, step(Operation::Merge, Continue)).await,
        FailReason::Conflicts
    );
    assert_eq!(
        failed_for(host, root, step(Operation::Rebase, Abort)).await,
        FailReason::Changed
    );
    assert_eq!(
        failed_for(host, root, resolve("f.txt", ResolveSide::Resolved, true)).await,
        FailReason::Markers
    );
    done(host, root, resolve("f.txt", ResolveSide::Ours, false)).await;
    assert_eq!(
        git_out(host, root, &["cat-file", "-p", ":f.txt"]).await,
        lines("MAIN").trim()
    );
    let continued = tokio::time::timeout(
        Duration::from_secs(20),
        done(host, root, step(Operation::Merge, Continue)),
    );
    continued.await.expect("the continue waited for an editor");
    assert!(progress::query(host, root).await.unwrap().is_none());
    assert_eq!(
        failed_for(host, root, resolve("f.txt", ResolveSide::Ours, false)).await,
        FailReason::Changed
    );
    let main = git_out(host, root, &["rev-parse", "HEAD"]).await;

    // Changes not committed that are in the way are told apart from other failures.
    done(host, root, branch_at("gv6/c2", &main)).await;
    write("f.txt", &lines("C2"));
    commit(host, root, "c2").await;
    done(host, root, checkout("gv6/main")).await;
    write("f.txt", &lines("DIRTY"));
    assert_eq!(
        failed_for(host, root, merge("gv6/c2", &main)).await,
        FailReason::Uncommitted
    );
    write("f.txt", &lines("MAIN"));
    assert!(progress::query(host, root).await.unwrap().is_none());

    // A rebase that conflicts, continued after taking the commit's side.
    done(host, root, branch_at("gv6/r", &main)).await;
    write("f.txt", &lines("R"));
    let r = commit(host, root, "rebased one").await;
    done(host, root, checkout("gv6/main")).await;
    write("f.txt", &lines("M2"));
    let main = commit(host, root, "main again").await;
    done(host, root, checkout("gv6/r")).await;
    let rebase = GitAction::Rebase {
        onto: "refs/heads/gv6/main".into(),
        head: r.clone(),
    };
    assert_eq!(
        paused(host, root, rebase.clone()).await,
        (Operation::Rebase, 1)
    );
    let line = progress::query(host, root).await.unwrap().unwrap();
    assert_eq!(line.operation, Operation::Rebase);
    assert_eq!(line.ours, "gv6/main");
    assert!(line.theirs.ends_with(" rebased one"), "{line:?}");
    assert_eq!(line.branch.as_deref(), Some("gv6/r"));
    assert_eq!(line.step, Some([1, 1]));
    done(host, root, resolve("f.txt", ResolveSide::Theirs, false)).await;
    let continued = tokio::time::timeout(
        Duration::from_secs(20),
        done(host, root, step(Operation::Rebase, Continue)),
    );
    continued.await.expect("the continue waited for an editor");
    assert_eq!(head(host, root).await.0.as_deref(), Some("gv6/r"));
    assert_eq!(git_out(host, root, &["rev-parse", "HEAD~1"]).await, main);
    assert_eq!(
        git_out(host, root, &["cat-file", "-p", "HEAD:f.txt"]).await,
        lines("R").trim()
    );

    // The same kind of rebase, aborted: the branch is where it was.
    done(host, root, branch_at("gv6/r2", &r)).await;
    let before = git_out(host, root, &["rev-parse", "HEAD"]).await;
    let rebase = GitAction::Rebase {
        onto: "refs/heads/gv6/main".into(),
        head: before.clone(),
    };
    assert_eq!(paused(host, root, rebase).await.0, Operation::Rebase);
    done(host, root, step(Operation::Rebase, Abort)).await;
    assert_eq!(
        head(host, root).await,
        (Some("gv6/r2".into()), Some(before))
    );

    // Cherry-picks: one that conflicts and is aborted, one that applies.
    done(host, root, checkout("gv6/main")).await;
    let cherry = |commit: &str, head: &str| GitAction::CherryPick {
        commit: commit.into(),
        head: head.into(),
    };
    assert_eq!(
        paused(host, root, cherry(&r, &main)).await,
        (Operation::CherryPick, 1)
    );
    let line = progress::query(host, root).await.unwrap().unwrap();
    assert_eq!(line.ours, "gv6/main");
    assert!(line.theirs.ends_with(" rebased one"), "{line:?}");
    done(host, root, step(Operation::CherryPick, Abort)).await;
    assert_eq!(head(host, root).await.1.as_deref(), Some(main.as_str()));
    done(host, root, branch_at("gv6/pick", &main)).await;
    write("pick.txt", "p\n");
    let pick = commit(host, root, "picked").await;
    done(host, root, checkout("gv6/main")).await;
    done(host, root, cherry(&pick, &main)).await;
    assert_eq!(
        git_out(host, root, &["log", "-1", "--format=%s"]).await,
        "picked"
    );
    let main = git_out(host, root, &["rev-parse", "HEAD"]).await;

    // Reverts: with the app's message, one that conflicts, and a merge commit Git refuses.
    let revert = |commit: &str, head: &str, message: &str| GitAction::Revert {
        commit: commit.into(),
        head: head.into(),
        message: message.into(),
    };
    done(host, root, revert(&main, &main, "되돌림 메시지")).await;
    assert_eq!(
        git_out(host, root, &["log", "-1", "--format=%s"]).await,
        "되돌림 메시지"
    );
    let main = git_out(host, root, &["rev-parse", "HEAD"]).await;
    write("f.txt", "staged\n");
    done(
        host,
        root,
        GitAction::Stage {
            paths: Some(vec!["f.txt".into()]),
        },
    )
    .await;
    assert_eq!(
        failed_for(host, root, revert(&ff, &main, "message")).await,
        FailReason::Uncommitted
    );
    done(host, root, GitAction::Unstage { paths: None }).await;
    done(
        host,
        root,
        GitAction::Discard {
            paths: vec!["f.txt".into()],
            untracked: Vec::new(),
        },
    )
    .await;
    assert_eq!(
        paused(host, root, revert(&main_f, &main, "")).await,
        (Operation::Revert, 1)
    );
    done(host, root, step(Operation::Revert, Abort)).await;
    assert_eq!(
        failed_for(host, root, revert(&merged, &main, "")).await,
        FailReason::Git
    );

    // A modify/delete conflict: our side deleted the file, so taking it deletes the file.
    done(host, root, branch_at("gv6/keep", &main)).await;
    write("other.txt", "changed\n");
    commit(host, root, "keep other").await;
    done(host, root, checkout("gv6/main")).await;
    git_out(host, root, &["rm", "-q", "--", "other.txt"]).await;
    let main = commit(host, root, "drop other").await;
    assert_eq!(
        paused(host, root, merge("gv6/keep", &main)).await,
        (Operation::Merge, 1)
    );
    assert_eq!(
        conflict_codes(host, root).await,
        [("other.txt".to_string(), Some("DU".to_string()))]
    );
    done(host, root, resolve("other.txt", ResolveSide::Ours, false)).await;
    assert!(conflict_codes(host, root).await.is_empty());
    done(host, root, step(Operation::Merge, Continue)).await;
    assert!(
        git_out(host, root, &["ls-files", "--", "other.txt"])
            .await
            .is_empty()
    );

    // A commit checked out leaves HEAD detached; a branch made there does not move it.
    done(host, root, GitAction::CheckoutCommit { commit: ff.clone() }).await;
    assert_eq!(head(host, root).await, (None, Some(ff.clone())));
    let at = GitAction::BranchAt {
        name: "gv6/at".into(),
        commit: base.clone(),
        checkout: false,
    };
    done(host, root, at).await;
    assert_eq!(head(host, root).await, (None, Some(ff.clone())));
    assert_eq!(git_out(host, root, &["rev-parse", "gv6/at"]).await, base);
    done(host, root, checkout("gv6/main")).await;
    git_out(host, root, &["config", "--unset", "core.editor"]).await;
}

#[tokio::test]
async fn every_merge_action_on_a_real_repository_of_this_pc() {
    if !has_git() {
        return;
    }
    let (host, repo, root) = native_repo("integrate");
    let write = |name: &str, content: &str| std::fs::write(repo.join(name), content).unwrap();
    integrate_scenario(&host, &root, &write).await;
    std::fs::remove_dir_all(&repo).unwrap();
}

/// A linked worktree keeps its own merge state, which `--git-path` finds.
#[tokio::test]
async fn a_linked_worktree_reads_its_own_progress() {
    if !has_git() {
        return;
    }
    let (host, repo, root) = native_repo("progress");
    let write = |name: &str, content: &str| std::fs::write(repo.join(name), content).unwrap();
    write("f.txt", &lines("b"));
    let base = commit(&host, &root, "base").await;
    done(&host, &root, branch_at("other", &base)).await;
    write("f.txt", &lines("O"));
    commit(&host, &root, "other").await;
    done(&host, &root, checkout("main")).await;
    write("f.txt", &lines("M"));
    commit(&host, &root, "main").await;
    let linked = repo.with_file_name(format!(
        "{}-linked",
        repo.file_name().unwrap().to_string_lossy()
    ));
    let linked_root = linked.to_str().unwrap().to_string();
    let add = GitAction::WorktreeAdd {
        path: linked_root.clone(),
        branch: "wt".into(),
        create: true,
    };
    done(&host, &root, add).await;
    let wt_head = git_out(&host, &linked_root, &["rev-parse", "HEAD"]).await;
    let merge = GitAction::Merge {
        name: "refs/heads/other".into(),
        head: wt_head,
    };
    assert_eq!(
        paused(&host, &linked_root, merge).await,
        (Operation::Merge, 1)
    );
    let line = progress::query(&host, &linked_root).await.unwrap().unwrap();
    assert_eq!((line.ours.as_str(), line.theirs.as_str()), ("wt", "other"));
    assert!(progress::query(&host, &root).await.unwrap().is_none());
    done(
        &host,
        &linked_root,
        step(Operation::Merge, SequenceStep::Abort),
    )
    .await;
    git_out(
        &host,
        &root,
        &["worktree", "remove", "--force", &linked_root],
    )
    .await;
    std::fs::remove_dir_all(&repo).unwrap();
}
