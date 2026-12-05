use super::*;
use crate::git_apply::tests::{done, has_git, native_repo};
use crate::git_worktrees::{WorktreeState, check, list};

fn add(path: &str, branch: &str, create: bool) -> GitAction {
    GitAction::WorktreeAdd {
        path: path.into(),
        branch: branch.into(),
        create,
    }
}

fn remove(path: &str) -> GitAction {
    GitAction::WorktreeRemove { path: path.into() }
}

#[test]
fn reads_the_worktree_actions_from_the_window() {
    let read = |text: &str| serde_json::from_str::<GitAction>(text).unwrap();
    assert_eq!(
        read(r#"{"kind":"worktreeAdd","path":"/srv/a-x","branch":"x","create":true}"#),
        add("/srv/a-x", "x", true)
    );
    assert_eq!(
        read(r#"{"kind":"worktreeRemove","path":"C:/a"}"#),
        remove("C:/a")
    );
}

#[test]
fn the_path_comes_after_the_separator_and_the_branch_is_a_name() {
    assert_eq!(
        plan(&add("/srv/app-feat", "feat", true)).unwrap(),
        vec![args([
            "--no-literal-pathspecs",
            "worktree",
            "add",
            "-q",
            "-b",
            "feat",
            "--",
            "/srv/app-feat"
        ])]
    );
    assert_eq!(
        plan(&add("/srv/app-old", "old", false)).unwrap(),
        vec![args([
            "--no-literal-pathspecs",
            "worktree",
            "add",
            "-q",
            "--",
            "/srv/app-old",
            "old"
        ])]
    );
    assert_eq!(
        plan(&remove("C:/src/app-x")).unwrap(),
        vec![args(["worktree", "remove", "--", "C:/src/app-x"])]
    );
    for bad in [
        "",
        "-x",
        "/srv/../etc",
        "C:\\a\\..\\b",
        "/srv/a\nb",
        "/srv/a\0",
    ] {
        assert!(plan(&add(bad, "x", true)).is_err(), "{bad:?}");
        assert!(plan(&remove(bad)).is_err(), "{bad:?}");
    }
    for bad in ["", "-b", "a b", "x\n"] {
        assert!(plan(&add("/srv/a", bad, true)).is_err(), "{bad:?}");
    }
    assert_eq!(
        shown(&plan(&add("/srv/a b", "x", true)).unwrap()[0]),
        "git worktree add -q -b x -- /srv/a b"
    );
}

async fn failed_with(host: &GitHost, root: &str, action: GitAction) -> (FailReason, String) {
    match super::super::apply(host, root, &action).await.unwrap() {
        GitApplyResult::Failed { reason, detail, .. } => (reason, detail),
        other => panic!("{action:?}: {other:?}"),
    }
}

async fn worktrees(host: &GitHost, root: &str) -> Vec<WorktreeState> {
    list(host, root).await.unwrap().worktrees
}

async fn by_branch(host: &GitHost, root: &str, branch: &str) -> WorktreeState {
    worktrees(host, root)
        .await
        .into_iter()
        .find(|w| w.branch.as_deref() == Some(branch))
        .unwrap_or_else(|| panic!("no worktree on {branch}"))
}

/// Writes `text` to `file` inside the folder `folder`.
pub(in crate::git_apply) type WriteIn<'a> = &'a dyn Fn(&str, &str, &str);

/// Adding, reading and removing worktrees of one real repository. `sibling` names a free folder
/// next to the repository.
pub(in crate::git_apply) async fn worktree_scenario(
    host: &GitHost,
    root: &str,
    sibling: &dyn Fn(&str) -> String,
    write: WriteIn<'_>,
) {
    write(root, "base.txt", "base\n");
    done(host, root, GitAction::Stage { paths: None }).await;
    let commit = |message: &str| GitAction::Commit {
        message: message.into(),
        amend: false,
    };
    done(host, root, commit("aw6 base")).await;
    let only = worktrees(host, root).await;
    assert_eq!(only.len(), 1);
    assert!(only[0].main && only[0].current);
    assert_eq!(only[0].changes, None, "a single worktree is not asked");

    // A new branch from HEAD, then the same path again, which is now taken.
    let feat = sibling("feat");
    let shown = done(host, root, add(&feat, "aw6/feat", true)).await;
    assert_eq!(
        shown,
        [format!("git worktree add -q -b aw6/feat -- {feat}")]
    );
    assert_eq!(
        failed_with(host, root, add(&feat, "aw6/other", true))
            .await
            .0,
        FailReason::Exists
    );

    // An existing branch, and one already checked out elsewhere, which Git refuses.
    done(
        host,
        root,
        GitAction::BranchCreate {
            name: "aw6/old".into(),
        },
    )
    .await;
    done(
        host,
        root,
        GitAction::Checkout {
            branch: "main".into(),
        },
    )
    .await;
    let old = sibling("old");
    done(host, root, add(&old, "aw6/old", false)).await;
    assert_eq!(
        failed_with(host, root, add(&sibling("again"), "main", false))
            .await
            .0,
        FailReason::Git
    );

    // Each one's state against the viewed HEAD.
    let feat_state = by_branch(host, root, "aw6/feat").await;
    let feat_path = feat_state.path.clone();
    write(&feat_path, "feat.txt", "f\n");
    done(host, &feat_path, GitAction::Stage { paths: None }).await;
    done(host, &feat_path, commit("on feat")).await;
    write(&feat_path, "loose.txt", "u\n");
    let old_path = by_branch(host, root, "aw6/old").await.path;
    write(root, "main.txt", "m\n");
    done(host, root, GitAction::Stage { paths: None }).await;
    done(host, root, commit("on main")).await;
    let all = worktrees(host, root).await;
    assert_eq!(all.len(), 3);
    let main = &all[0];
    assert!(main.main && main.current);
    assert_eq!(
        (main.changes, main.ahead, main.behind),
        (Some(0), Some(0), Some(0))
    );
    let feat_state = by_branch(host, root, "aw6/feat").await;
    assert!(!feat_state.main && !feat_state.current);
    assert_eq!(
        (feat_state.changes, feat_state.ahead, feat_state.behind),
        (Some(1), Some(1), Some(1))
    );
    let old_state = by_branch(host, root, "aw6/old").await;
    assert_eq!(
        (old_state.changes, old_state.ahead, old_state.behind),
        (Some(0), Some(0), Some(1))
    );

    // A worktree with an untracked file is not removed, and Git is not asked.
    let checked = check(host, root, &feat_path).await.unwrap();
    assert_eq!(checked.changes, Some(1));
    assert!(checked.links.is_empty() && checked.link_error.is_none());
    assert_eq!(
        failed_with(host, root, remove(&feat_path)).await,
        (FailReason::Dirty, String::new())
    );
    assert_eq!(worktrees(host, root).await.len(), 3);

    // The viewed one, the main one and a path that is none of them are refused.
    for path in [root.to_string(), main.path.clone(), sibling("none")] {
        assert!(
            super::super::apply(host, root, &remove(&path))
                .await
                .is_err(),
            "{path}"
        );
    }
    let from_feat = super::super::apply(host, &feat_path, &remove(&feat_path)).await;
    assert!(from_feat.is_err(), "{from_feat:?}");

    // A clean one goes, its branch stays.
    let shown = done(host, root, remove(&old_path)).await;
    assert_eq!(
        shown.last().unwrap(),
        &format!("git worktree remove -- {old_path}")
    );
    let left = worktrees(host, root).await;
    assert_eq!(left.len(), 2);
    assert!(left.iter().all(|w| w.path != old_path));
    let refs = crate::git_diff::refs(host, root).await.unwrap().refs;
    assert!(refs.iter().any(|r| r == "refs/heads/aw6/old"));
}

fn native_sibling(root: &str) -> impl Fn(&str) -> String + '_ {
    move |name: &str| format!("{root}-{name}")
}

fn native_write(folder: &str, file: &str, text: &str) {
    std::fs::write(std::path::Path::new(folder).join(file), text).unwrap();
}

/// Removes the repository and every sibling folder a scenario made next to it.
fn clean_native(repo: &std::path::Path) {
    let name = repo.file_name().unwrap().to_string_lossy().to_string();
    for entry in std::fs::read_dir(repo.parent().unwrap()).unwrap().flatten() {
        if entry.file_name().to_string_lossy().starts_with(&name) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[tokio::test]
async fn worktrees_of_a_real_repository_of_this_pc() {
    if !has_git() {
        return;
    }
    let (host, repo, root) = native_repo("worktree");
    worktree_scenario(&host, &root, &native_sibling(&root), &native_write).await;

    // A locked one is refused before anything in it is touched.
    let feat = by_branch(&host, &root, "aw6/feat").await.path;
    std::fs::remove_file(std::path::Path::new(&feat).join("loose.txt")).unwrap();
    let locked = std::process::Command::new(crate::git_credential::git_program().unwrap())
        .args(["-C", &root, "worktree", "lock", &feat])
        .output()
        .unwrap();
    assert!(locked.status.success(), "{locked:?}");
    assert!(by_branch(&host, &root, "aw6/feat").await.locked);
    let refused = super::super::apply(&host, &root, &remove(&feat)).await;
    assert_eq!(
        refused.unwrap_err(),
        Msg::NATIVE_GIT_WORKTREES_LOCKED.text()
    );
    assert!(std::path::Path::new(&feat).exists());
    clean_native(&repo);
}

/// The measured loss: Git for Windows, removing a worktree whose ignored `node_modules` is a
/// junction, deleted the files of the junction's target. Here the link goes first and the target
/// keeps its files; a link that cannot be removed stops the delete.
#[cfg(windows)]
#[tokio::test]
async fn a_junction_inside_a_worktree_is_removed_first_and_its_target_kept() {
    use crate::git_worktrees::tests::{hold, junction};
    if !has_git() {
        return;
    }
    let (host, repo, root) = native_repo("junction");
    native_write(&root, ".gitignore", "node_modules\n");
    done(&host, &root, GitAction::Stage { paths: None }).await;
    let commit = GitAction::Commit {
        message: "ignore".into(),
        amend: false,
    };
    done(&host, &root, commit).await;
    let outside = repo.with_file_name(format!(
        "{}-target",
        repo.file_name().unwrap().to_string_lossy()
    ));
    std::fs::create_dir_all(outside.join("pkg")).unwrap();
    std::fs::write(outside.join("pkg").join("index.js"), "kept").unwrap();

    done(&host, &root, add(&format!("{root}-j1"), "aw6/j1", true)).await;
    let path = by_branch(&host, &root, "aw6/j1").await.path;
    junction(&std::path::Path::new(&path).join("node_modules"), &outside);
    let checked = check(&host, &root, &path).await.unwrap();
    assert_eq!(checked.changes, Some(0), "an ignored junction is no change");
    assert_eq!(checked.links, ["node_modules"]);
    assert_eq!(checked.link_count, 1);
    let shown = done(&host, &root, remove(&path)).await;
    assert_eq!(shown[0], "rmdir node_modules");
    assert!(!std::path::Path::new(&path).exists());
    assert_eq!(
        std::fs::read(outside.join("pkg").join("index.js")).unwrap(),
        b"kept"
    );

    // A link held open cannot be removed, and the worktree stays as it was.
    done(&host, &root, add(&format!("{root}-j2"), "aw6/j2", true)).await;
    let path = by_branch(&host, &root, "aw6/j2").await.path;
    let link = std::path::Path::new(&path).join("node_modules");
    junction(&link, &outside);
    let held = hold(&link);
    let (reason, detail) = failed_with(&host, &root, remove(&path)).await;
    assert_eq!(reason, FailReason::Links);
    assert!(detail.contains("node_modules"), "{detail}");
    assert!(link.exists());
    assert_eq!(worktrees(&host, &root).await.len(), 2);
    drop(held);
    done(&host, &root, remove(&path)).await;
    assert_eq!(
        std::fs::read(outside.join("pkg").join("index.js")).unwrap(),
        b"kept"
    );
    clean_native(&repo);
}

/// Needs a WSL distribution with git: `DACHSTERM_WSL=<name> cargo test ... -- --ignored`.
#[cfg(windows)]
#[tokio::test]
#[ignore]
async fn worktrees_of_a_real_repository_inside_wsl() {
    let name = std::env::var("DACHSTERM_WSL").expect("DACHSTERM_WSL");
    let wsl = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap())
        .join("System32")
        .join("wsl.exe");
    let mut target = crate::local::Target::for_test(&format!("wsl:{name}"), "wsl");
    target.program = wsl.clone();
    let folder = format!("/tmp/dachsterm worktree {} it's", std::process::id());
    let sh = |script: &str, extra: &[&str]| {
        let mut command = std::process::Command::new(&wsl);
        command.args(["--distribution", &name, "--exec", "sh", "-c", script, "sh"]);
        command.args(extra);
        let done = command.output().unwrap();
        assert!(done.status.success(), "{done:?}");
    };
    sh(
        "rm -rf \"$1\" \"$1\"-*; mkdir -p \"$1\" && cd \"$1\" && git init -q -b main && \
         git config user.email p@example.invalid && git config user.name p && \
         git config commit.gpgsign false",
        &[&folder],
    );
    let write = |dir: &str, file: &str, text: &str| {
        sh("printf '%s' \"$3\" > \"$1/$2\"", &[dir, file, text]);
    };
    let host = GitHost::local(target).await.unwrap();
    let sibling = |name: &str| format!("{folder}-{name}");
    worktree_scenario(&host, &folder, &sibling, &write).await;
    sh("rm -rf \"$1\" \"$1\"-*", &[&folder]);
}
