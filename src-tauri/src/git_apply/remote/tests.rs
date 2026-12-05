use super::*;
use crate::git_apply::{
    GitApplyResult, apply,
    tests::{done, has_git, native_repo},
};
use crate::git_status::view::{GitViewResult, query};

fn text(key: Msg) -> String {
    key.into()
}

#[test]
fn reads_each_remote_action_from_the_window() {
    let read = |text: &str| serde_json::from_str::<GitAction>(text).unwrap();
    assert_eq!(
        read(r#"{"kind":"remoteAdd","name":"origin","url":"git@h:x"}"#),
        GitAction::RemoteAdd {
            name: "origin".into(),
            url: "git@h:x".into()
        }
    );
    assert_eq!(
        read(r#"{"kind":"remoteSetUrl","name":"o","url":"/srv/x.git"}"#),
        GitAction::RemoteSetUrl {
            name: "o".into(),
            url: "/srv/x.git".into()
        }
    );
    assert_eq!(read(r#"{"kind":"init"}"#), GitAction::Init);
}

#[test]
fn urls_without_secrets_are_kept_as_they_are() {
    for url in [
        "https://github.com/o/r.git",
        "https://org@dev.azure.com/org/p/_git/r",
        "http://example.com:8080/r.git",
        "ssh://git@host:2222/srv/r.git",
        "ssh://host/srv/r.git",
        "git@github.com:o/r.git",
        "host:r.git",
        "/srv/git/r.git",
        "../r.git",
        "C:\\repos\\a@b",
        "C:/repos/r.git",
        "file:///srv/r.git",
        "/srv/my repos/r.git",
        "persistent-https::https://host/r.git",
        "https://user%40mail.com@host/r.git",
    ] {
        assert_eq!(check_url(url), Ok(()), "{url}");
        assert_eq!(hide_secret(url), None, "{url}");
    }
}

#[test]
fn a_password_or_token_in_a_url_is_refused_and_hidden() {
    let secret = text(Msg::NATIVE_GIT_REMOTE_URL_SECRET);
    for (url, hidden) in [
        ("https://u:pa55@host/r.git", "https://u:***@host/r.git"),
        ("https://u%3Apw@host/r", "https://u:***@host/r"),
        (
            "https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/o/r.git",
            "https://***@github.com/o/r.git",
        ),
        (
            "https://glpat-xxxxxxxxxxxxxxxxxxxx@gitlab.com/o/r.git",
            "https://***@gitlab.com/o/r.git",
        ),
        (
            "https://a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6@host/r",
            "https://***@host/r",
        ),
        (
            "https://x-access-token:tok@github.com/o/r",
            "https://x-access-token:***@github.com/o/r",
        ),
        ("ssh://git:pw@host/r.git", "ssh://git:***@host/r.git"),
        ("user:pw@host:path/r.git", "user:***@host:path/r.git"),
        (
            "persistent-https::https://u:p@host/r",
            "persistent-https::https://u:***@host/r",
        ),
    ] {
        assert_eq!(check_url(url), Err(secret.clone()), "{url}");
        assert_eq!(hide_secret(url).as_deref(), Some(hidden), "{url}");
    }
}

#[test]
fn options_commands_and_broken_urls_are_refused() {
    let invalid = text(Msg::NATIVE_GIT_REMOTE_URL_INVALID);
    let option = text(Msg::NATIVE_GIT_REMOTE_URL_OPTION);
    assert_eq!(check_url("--upload-pack=touch x"), Err(option.clone()));
    assert_eq!(check_url("-oProxyCommand=x"), Err(option));
    for url in ["ext::sh -c touch% /tmp/x", "EXT::x", "fd::17"] {
        let transport = url.split("::").next().unwrap();
        assert_eq!(
            check_url(url),
            Err(Msg::NATIVE_GIT_REMOTE_URL_TRANSPORT.format(&[("transport", &transport)])),
            "{url}"
        );
    }
    for url in [
        "",
        " https://h/r",
        "https://h/r ",
        "https://h/r\n",
        "a\u{7}b",
    ] {
        assert_eq!(check_url(url), Err(invalid.clone()), "{url:?}");
    }
    assert_eq!(check_url(&"a".repeat(MAX_PATH + 1)), Err(invalid));
}

#[test]
fn names_and_urls_come_after_the_separator() {
    let plan_of = |action| plan(&action);
    assert_eq!(
        plan_of(GitAction::RemoteAdd {
            name: "origin".into(),
            url: "git@h:x".into()
        }),
        Ok(vec![args(["remote", "add", "--", "origin", "git@h:x"])])
    );
    assert_eq!(
        plan_of(GitAction::RemoteRename {
            from: "a".into(),
            to: "b".into()
        }),
        Ok(vec![args(["remote", "rename", "--", "a", "b"])])
    );
    assert_eq!(
        plan_of(GitAction::RemoteRemove { name: "a".into() }),
        Ok(vec![args(["remote", "remove", "--", "a"])])
    );
    assert_eq!(plan_of(GitAction::Init), Ok(vec![args(["init", "-q"])]));
    let bad_name = text(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID);
    for name in ["-x", "a b", ""] {
        assert_eq!(
            plan_of(GitAction::RemoteRemove { name: name.into() }),
            Err(bad_name.clone())
        );
    }
    assert!(
        plan_of(GitAction::RemoteSetUrl {
            name: "a".into(),
            url: "ext::sh".into()
        })
        .is_err()
    );
}

#[test]
fn the_list_groups_urls_by_remote_and_hides_secrets() {
    let out = b"remote.origin.url\ngit@h:o/r.git\0\
remote.my.dotted.url\n/srv/r.git\0\
remote.origin.pushurl\nssh://git@h/push.git\0\
remote.leak.url\nhttps://u:topsecret@h/r.git\0\
remote.my.dotted.pushurl\nhttps://ghp_abcdefghijklmnopqrstuvwxyz0123456789@h/r\0";
    let list = parse_remotes(out);
    assert!(!list.truncated);
    assert_eq!(
        list.remotes,
        vec![
            RemoteEntry {
                name: "origin".into(),
                fetch_url: "git@h:o/r.git".into(),
                push_urls: vec!["ssh://git@h/push.git".into()],
                hidden: false,
            },
            RemoteEntry {
                name: "my.dotted".into(),
                fetch_url: "/srv/r.git".into(),
                push_urls: vec!["https://***@h/r".into()],
                hidden: true,
            },
            RemoteEntry {
                name: "leak".into(),
                fetch_url: "https://u:***@h/r.git".into(),
                push_urls: vec![],
                hidden: true,
            },
        ]
    );
    assert_eq!(parse_remotes(b"").remotes, vec![]);
    let many: Vec<u8> = (0..=MAX_REMOTES)
        .flat_map(|n| format!("remote.r{n}.url\n/x\0").into_bytes())
        .collect();
    let list = parse_remotes(&many);
    assert_eq!(list.remotes.len(), MAX_REMOTES);
    assert!(list.truncated);
}

fn names(list: &RemoteList) -> Vec<(&str, &str)> {
    list.remotes
        .iter()
        .map(|remote| (remote.name.as_str(), remote.fetch_url.as_str()))
        .collect()
}

/// Every remote action on a real repository, read back through `remotes`, then `init` in `fresh`,
/// a folder that is not a repository.
pub(in crate::git_apply) async fn remote_scenario(host: &GitHost, root: &str, fresh: &str) {
    assert_eq!(remotes(host, root).await.unwrap().remotes, vec![]);
    let add = |name: &str, url: &str| GitAction::RemoteAdd {
        name: name.into(),
        url: url.into(),
    };
    assert_eq!(
        done(host, root, add("origin", "ssh://git@example.invalid/x.git")).await,
        ["git remote add -- origin ssh://git@example.invalid/x.git"]
    );
    done(host, root, add("team", "git@example.invalid:team/y.git")).await;
    assert_eq!(
        names(&remotes(host, root).await.unwrap()),
        [
            ("origin", "ssh://git@example.invalid/x.git"),
            ("team", "git@example.invalid:team/y.git")
        ]
    );

    // A URL with a password is refused before Git runs, and Git refuses a name it already has.
    assert_eq!(
        apply(host, root, &add("leak", "https://u:pw@example.invalid/r")).await,
        Err(text(Msg::NATIVE_GIT_REMOTE_URL_SECRET))
    );
    let GitApplyResult::Failed { detail, .. } = apply(host, root, &add("origin", "/srv/other.git"))
        .await
        .unwrap()
    else {
        panic!("a second origin was added");
    };
    assert!(detail.contains("already exists"), "{detail}");

    done(
        host,
        root,
        GitAction::RemoteRename {
            from: "origin".into(),
            to: "upstream".into(),
        },
    )
    .await;
    done(
        host,
        root,
        GitAction::RemoteSetUrl {
            name: "upstream".into(),
            url: "https://example.invalid/z.git".into(),
        },
    )
    .await;
    assert_eq!(
        names(&remotes(host, root).await.unwrap()),
        // A renamed remote keeps its place in the config.
        [
            ("upstream", "https://example.invalid/z.git"),
            ("team", "git@example.invalid:team/y.git")
        ]
    );

    // A secret written into the config by other means never leaves the backend whole.
    let config = |key: &str, value: &str| {
        vec![
            "config".to_string(),
            "--add".to_string(),
            key.to_string(),
            value.to_string(),
        ]
    };
    let written = git_run(
        host,
        root,
        &[
            config(
                "remote.leak.url",
                "https://u:topsecret@example.invalid/r.git",
            ),
            config(
                "remote.leak.pushurl",
                "https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@example.invalid/r",
            ),
        ],
        LIST_LIMITS,
    )
    .await
    .unwrap();
    assert_eq!(written.exit, Some(0));
    let list = remotes(host, root).await.unwrap();
    let leak = list.remotes.iter().find(|r| r.name == "leak").unwrap();
    assert!(leak.hidden);
    assert_eq!(leak.fetch_url, "https://u:***@example.invalid/r.git");
    assert_eq!(leak.push_urls, ["https://***@example.invalid/r"]);
    let all = format!("{list:?}");
    assert!(!all.contains("topsecret") && !all.contains("ghp_"), "{all}");

    for name in ["leak", "team", "upstream"] {
        done(host, root, GitAction::RemoteRemove { name: name.into() }).await;
    }
    assert_eq!(remotes(host, root).await.unwrap().remotes, vec![]);

    assert_eq!(done(host, fresh, GitAction::Init).await, ["git init -q"]);
    assert!(matches!(
        query(host, fresh).await.unwrap(),
        GitViewResult::Repo { .. }
    ));
}

#[tokio::test]
async fn remotes_and_init_on_a_real_repository_of_this_pc() {
    if !has_git() {
        return;
    }
    let (host, repo, root) = native_repo("remote");
    let fresh = repo.with_file_name(format!(
        "{} init",
        repo.file_name().unwrap().to_string_lossy()
    ));
    let _ = std::fs::remove_dir_all(&fresh);
    std::fs::create_dir_all(&fresh).unwrap();
    remote_scenario(&host, &root, fresh.to_str().unwrap()).await;
    std::fs::remove_dir_all(&repo).unwrap();
    std::fs::remove_dir_all(&fresh).unwrap();
}

/// Needs a WSL distribution with git: `DACHSTERM_WSL=<name> cargo test ... -- --ignored`.
#[cfg(windows)]
#[tokio::test]
#[ignore]
async fn remotes_and_init_of_a_real_repository_inside_wsl() {
    let name = std::env::var("DACHSTERM_WSL").expect("DACHSTERM_WSL");
    let wsl = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap())
        .join("System32")
        .join("wsl.exe");
    let mut target = crate::local::Target::for_test(&format!("wsl:{name}"), "wsl");
    target.program = wsl.clone();
    let folder = format!("/tmp/dachsterm remote {} it's", std::process::id());
    let fresh = format!("{folder}-init");
    let sh = |script: &str, extra: &[&str]| {
        let mut command = std::process::Command::new(&wsl);
        command.args(["--distribution", &name, "--exec", "sh", "-c", script, "sh"]);
        command.args(extra);
        let done = command.output().unwrap();
        assert!(done.status.success(), "{done:?}");
    };
    sh(
        "rm -rf \"$1\" \"$1\"-init; mkdir -p \"$1\" \"$1\"-init && cd \"$1\" && \
         git init -q -b main",
        &[&folder],
    );
    let host = GitHost::local(target).await.unwrap();
    remote_scenario(&host, &folder, &fresh).await;
    sh("rm -rf \"$1\" \"$1\"-init", &[&folder]);
}
