use super::*;

const A: &str = "1111111111111111111111111111111111111111";
const B: &str = "2222222222222222222222222222222222222222";
const C: &str = "3333333333333333333333333333333333333333";
const D: &str = "4444444444444444444444444444444444444444";

/// What `git log --follow --name-status -z` prints for one commit.
fn record(hash: &str, parents: &str, author: &str, subject: &str, entries: &[&str]) -> Vec<u8> {
    let mut out = format!("{hash}\0{parents}\0{author}\01796461922\0{subject}\0\0").into_bytes();
    for (index, entry) in entries.iter().enumerate() {
        if index == 0 {
            out.push(b'\n');
        }
        out.extend_from_slice(entry.as_bytes());
        out.push(0);
    }
    out
}

/// A file entry as its path, old path and change.
type Entry<'a> = (&'a str, Option<&'a str>, Change);

fn summary(commits: &[FileCommit]) -> Vec<(&str, Vec<Entry<'_>>)> {
    commits
        .iter()
        .map(|c| {
            let files = c
                .files
                .iter()
                .map(|f| (f.path.as_str(), f.old_path.as_deref(), f.change))
                .collect();
            (c.subject.as_str(), files)
        })
        .collect()
}

#[test]
fn reads_korean_text_renames_and_a_merge_without_a_diff() {
    let mut out = record(A, B, "홍길동", "끝 정리", &["M", "새 이름.txt"]);
    out.extend(record(
        B,
        &format!("{C} {D}"),
        "홍길동",
        "Merge branch 'side'",
        &[],
    ));
    out.extend(record(
        C,
        D,
        "김 철수",
        "이름 바꿈",
        &["R100", "첫 파일.txt", "새 이름.txt"],
    ));
    out.extend(record(D, "", "홍길동", "처음", &["A", "첫 파일.txt"]));
    let (commits, has_more) = parse_history(&out).unwrap();
    assert!(!has_more);
    assert_eq!(
        summary(&commits),
        vec![
            ("끝 정리", vec![("새 이름.txt", None, Change::Modified)]),
            ("Merge branch 'side'", vec![]),
            (
                "이름 바꿈",
                vec![("새 이름.txt", Some("첫 파일.txt"), Change::Renamed)]
            ),
            ("처음", vec![("첫 파일.txt", None, Change::Added)]),
        ]
    );
    assert_eq!(commits[1].parents, [C, D]);
    assert_eq!(commits[2].author, "김 철수");
    assert_eq!(commits[3].parents, Vec::<String>::new());
    assert_eq!(commits[0].time, 1_796_461_922);
    assert!(commits.iter().flat_map(|c| &c.files).all(|f| f.readable));
}

#[test]
fn a_name_that_is_not_utf8_cannot_be_asked_for_and_broken_output_is_refused() {
    let mut out = format!("{A}\0\0a\x001\0s\0\0\nM\0").into_bytes();
    out.extend_from_slice(b"bad\xffname\0");
    let (commits, _) = parse_history(&out).unwrap();
    assert!(!commits[0].files[0].readable);
    assert_eq!(parse_history(b"").unwrap().0, vec![]);
    assert!(parse_history(b"not a hash\0p\0a\x001\0s\0").is_none());
    assert!(parse_history(format!("{A}\0\0a").as_bytes()).is_none());
}

#[test]
fn stops_at_the_limit() {
    let mut out = Vec::new();
    for _ in 0..=MAX_HISTORY {
        out.extend(record(A, "", "a", "s", &["M", "f"]));
    }
    let (commits, has_more) = parse_history(&out).unwrap();
    assert_eq!((commits.len(), has_more), (MAX_HISTORY, true));
}

#[test]
fn the_path_follows_the_separator_and_settings_cannot_change_names() {
    let command = history_command("-rf $(x)");
    assert_eq!(command[command.len() - 3..], ["HEAD", "--", "-rf $(x)"]);
    assert_eq!(
        command[..4],
        ["-c", "diff.relative=false", "-c", "core.quotePath=false"]
    );
    for needed in [
        "--follow",
        "-z",
        "--no-show-signature",
        "--no-color",
        "--max-count=201",
    ] {
        assert!(command.iter().any(|a| a == needed), "{needed}");
    }
    assert_eq!(
        parse_start(b"/srv/app\n\0src/lib/\n\0abc\n"),
        Some(("/srv/app".into(), "src/lib/".into()))
    );
    assert_eq!(
        parse_start(b"C:/repo\n\0\n\0"),
        Some(("C:/repo".into(), String::new()))
    );
    assert_eq!(parse_start(b""), None);
}

pub(crate) fn git(folder: &std::path::Path, args: &[&str]) {
    crate::git_diff::tests::git(folder, args);
}

/// The same folder however it is spelled. Windows can give TEMP as an 8.3 short name
/// (`C:/Users/RUNNER~1/...` on CI runners), while Git answers with the long one. A WSL path does
/// not resolve on Windows, so it has to match as written.
fn same_folder(a: &str, b: &str) -> bool {
    a == b
        || matches!(
            (std::fs::canonicalize(a), std::fs::canonicalize(b)),
            (Ok(x), Ok(y)) if x == y
        )
}

/// What both real tests find: a file renamed in a subfolder, then changed on a branch merged back.
fn check(log: FileLog, root: &str) {
    let FileLog::Log {
        root: found,
        path,
        commits,
        has_more,
    } = log
    else {
        panic!("not a log: {log:?}");
    };
    assert!(same_folder(&found, root), "{found} is not {root}");
    assert_eq!(path, "src/새 이름.txt");
    assert!(!has_more);
    let subjects: Vec<_> = commits.iter().map(|c| c.subject.as_str()).collect();
    assert_eq!(subjects, ["옆 가지", "이름 바꿈", "처음"]);
    assert_eq!(
        summary(&commits)[1].1,
        vec![("src/새 이름.txt", Some("src/첫 파일.txt"), Change::Renamed)]
    );
    assert_eq!(summary(&commits)[2].1[0].0, "src/첫 파일.txt");
    assert_eq!(commits[0].author, "probe");
}

/// This PC's real git: asked from the file's own folder, and before the first commit.
#[tokio::test]
async fn follows_a_renamed_file_in_a_real_repository() {
    let Some(program) = crate::git_credential::git_program() else {
        return;
    };
    let repo = std::env::temp_dir().join(format!("dachsterm-history-{} 한글", std::process::id()));
    let _ = std::fs::remove_dir_all(&repo);
    std::fs::create_dir_all(repo.join("src")).unwrap();
    let root = repo.to_str().unwrap().replace('\\', "/");
    let host = GitHost::Native(Some(program));
    git(&repo, &["init", "-q", "-b", "main"]);
    std::fs::write(repo.join("src/첫 파일.txt"), "one\ntwo\nthree\n").unwrap();
    let empty = history(&host, &format!("{root}/src"), "첫 파일.txt").await;
    assert!(matches!(empty, Ok(FileLog::Log { ref commits, .. }) if commits.is_empty()));
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-qm", "처음"]);
    git(&repo, &["mv", "src/첫 파일.txt", "src/새 이름.txt"]);
    git(&repo, &["commit", "-qm", "이름 바꿈"]);
    git(&repo, &["checkout", "-q", "-b", "side"]);
    std::fs::write(repo.join("src/새 이름.txt"), "one\ntwo\nthree\nfour\n").unwrap();
    git(&repo, &["commit", "-qam", "옆 가지"]);
    git(&repo, &["checkout", "-q", "main"]);
    git(&repo, &["merge", "-q", "--ff-only", "side"]);

    let from_folder = history(&host, &format!("{root}/src"), "새 이름.txt").await;
    check(from_folder.unwrap(), &root);
    let from_root = history(&host, &root, "src/새 이름.txt").await;
    check(from_root.unwrap(), &root);
    assert!(history(&host, &root, "../x").await.is_err());
    let outside = std::env::temp_dir().to_str().unwrap().replace('\\', "/");
    let not_repo = history(&host, &outside, "x").await.unwrap();
    assert!(matches!(not_repo, FileLog::NotRepo { .. }), "{not_repo:?}");
    std::fs::remove_dir_all(&repo).unwrap();
}

/// Needs a WSL distribution with git: `DACHSTERM_WSL=<name> cargo test ... -- --ignored`.
#[cfg(windows)]
#[tokio::test]
#[ignore]
async fn wsl_follows_the_same_renamed_file() {
    let name = std::env::var("DACHSTERM_WSL").expect("DACHSTERM_WSL");
    let wsl = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap())
        .join("System32")
        .join("wsl.exe");
    let folder = format!("/tmp/dachsterm history {} it's", std::process::id());
    let quoted = format!("'{}'", folder.replace('\'', r"'\''"));
    let git = "git -c user.name=probe -c user.email=probe@example.invalid";
    let script = format!(
        "set -e; rm -rf {quoted}; mkdir -p {quoted}/src; cd {quoted}; \
         git init -q -b main; printf 'one\\ntwo\\nthree\\n' > 'src/첫 파일.txt'; \
         {git} add .; {git} commit -qm 처음; \
         {git} mv 'src/첫 파일.txt' 'src/새 이름.txt'; {git} commit -qm '이름 바꿈'; \
         {git} checkout -q -b side; printf 'four\\n' >> 'src/새 이름.txt'; \
         {git} commit -qam '옆 가지'; {git} checkout -q main; {git} merge -q --ff-only side"
    );
    let done = std::process::Command::new(&wsl)
        .args(["--distribution", &name, "--exec", "sh", "-c", &script])
        .output()
        .unwrap();
    assert!(done.status.success(), "{done:?}");

    let mut target = crate::local::Target::for_test(&format!("wsl:{name}"), "wsl");
    target.program = wsl.clone();
    let host = GitHost::local(target).await.unwrap();
    check(
        history(&host, &format!("{folder}/src"), "새 이름.txt")
            .await
            .unwrap(),
        &folder,
    );

    // The review of a branch and the diff tab of two revisions, on the same host.
    let refs = crate::git_diff::DiffBase::Refs {
        left: "HEAD".into(),
        right: "refs/heads/side".into(),
    };
    let listed = crate::git_diff::list(&host, &folder, &refs).await.unwrap();
    assert!(
        matches!(listed, crate::git_diff::DiffList::Files { ref files, .. } if files.is_empty()),
        "side is merged, so it changed nothing HEAD lacks: {listed:?}"
    );
    let first = crate::git_diff::DiffBase::Refs {
        left: "refs/heads/side".into(),
        right: "HEAD".into(),
    };
    assert!(crate::git_diff::list(&host, &folder, &first).await.is_ok());
    let done = std::process::Command::new(&wsl)
        .args([
            "--distribution",
            &name,
            "--exec",
            "sh",
            "-c",
            &format!("rm -rf {quoted}"),
        ])
        .output()
        .unwrap();
    assert!(done.status.success());
}
