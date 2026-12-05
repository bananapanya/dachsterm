use super::*;
use std::path::PathBuf;

const ZERO: &str = "0000000000000000000000000000000000000000";

fn output(stdout: &[u8], stderr: &str, exit: u32) -> Output {
    Output {
        stdout: stdout.to_vec(),
        stderr: stderr.as_bytes().to_vec(),
        exit: Some(exit),
    }
}

fn pair(folder: &str, name: &str) -> (String, String) {
    (folder.to_string(), name.to_string())
}

#[test]
fn a_server_or_wsl_path_splits_into_its_folder_and_name() {
    assert_eq!(
        split_path("/srv/a b/파일.txt", false).unwrap(),
        pair("/srv/a b", "파일.txt")
    );
    assert_eq!(split_path("/x", false).unwrap(), pair("/", "x"));
    assert_eq!(split_path("/srv/-rf", false).unwrap(), pair("/srv", "-rf"));
    for bad in [
        "",
        "x/y",
        "/srv/",
        "/srv/..",
        "/srv/.",
        "/a\0b",
        "C:\\a.txt",
    ] {
        assert!(split_path(bad, false).is_err(), "{bad:?}");
    }
    assert!(split_path(&format!("/{}", "a".repeat(MAX_PATH)), false).is_err());
}

#[test]
fn this_pcs_path_must_be_absolute() {
    let folder = std::env::temp_dir().join("폴더 a");
    let file = folder.join("파일.txt");
    assert_eq!(
        split_path(file.to_str().unwrap(), true).unwrap(),
        pair(folder.to_str().unwrap(), "파일.txt")
    );
    assert!(split_path("a.txt", true).is_err());
    assert!(split_path("", true).is_err());
}

#[test]
fn the_name_comes_after_the_separator_in_every_command() {
    let [root, tracked, blame] = commands("-x $(y)");
    assert_eq!(root, ["rev-parse", "--show-toplevel"]);
    assert_eq!(tracked[tracked.len() - 2..], ["--", "-x $(y)"]);
    assert_eq!(blame[blame.len() - 2..], ["--", "-x $(y)"]);
    assert!(blame.contains(&"--porcelain".to_string()));
    assert!(blame.contains(&"--no-textconv".to_string()));
    assert_eq!(blame[..2], ["-c", "core.quotePath=false"]);
}

#[test]
fn which_command_failed_says_why_there_are_no_authors() {
    let no_git = "no git";
    let read =
        |stdout: &[u8], stderr: &str, exit| reading(output(stdout, stderr, exit), "utf-8", no_git);
    assert_eq!(
        read(b"/r\n\0a.txt\n\0x 1 1 1\n\tone\n", "", 0).unwrap(),
        BlameRead::Blame {
            root: "/r".into(),
            porcelain: "x 1 1 1\n\tone\n".into()
        }
    );
    assert_eq!(
        read(b"/r\n\0a\n\0x 1 1 1\n\ta\0b\n", "", 0).unwrap(),
        BlameRead::Binary
    );
    let outside = "fatal: not a git repository (or any of the parent directories): .git";
    assert_eq!(read(b"", outside, 128).unwrap(), BlameRead::Outside);
    assert_eq!(
        read(b"/r\n\0", "error: pathspec 'a' did not match", 1).unwrap(),
        BlameRead::Untracked
    );
    let dubious = read(b"", "fatal: detected dubious ownership in repository", 128);
    assert!(dubious.unwrap_err().contains("dubious ownership"));
    assert_eq!(read(b"", "", NO_GIT).unwrap_err(), no_git);
    assert!(read(b"", "cannot enter", 2).is_err());
    let failed = read(b"/r\n\0a\n\0", "fatal: no such path 'a' in HEAD", 128);
    assert!(failed.unwrap_err().contains("no such path"));
}

#[test]
fn each_lines_text_is_decoded_from_the_files_encoding() {
    let (korean, _, _) = encoding_rs::EUC_KR.encode("한글 줄");
    let mut porcelain = "author 홍길동 🐶\nsummary 제목\n\t".as_bytes().to_vec();
    porcelain.extend_from_slice(&korean);
    porcelain.extend_from_slice(b"\n");
    assert_eq!(
        decode(&porcelain, "euc-kr"),
        "author 홍길동 🐶\nsummary 제목\n\t한글 줄\n"
    );
    // An unknown label reads as UTF-8 rather than failing the whole view.
    assert_eq!(decode("\t줄".as_bytes(), "x-unknown"), "\t줄");
    assert_eq!(
        decode("\t\u{feff}첫\n\t\u{feff}둘".as_bytes(), "utf-8-bom"),
        "\t첫\n\t\u{feff}둘"
    );
}

#[test]
fn serializes_for_the_window() {
    let blame = BlameRead::Blame {
        root: "/r".into(),
        porcelain: "p".into(),
    };
    assert_eq!(
        serde_json::to_string(&blame).unwrap(),
        r#"{"kind":"blame","root":"/r","porcelain":"p"}"#
    );
    assert_eq!(
        serde_json::to_string(&BlameRead::TimedOut).unwrap(),
        r#"{"kind":"timedOut"}"#
    );
}

fn git(repo: &Path, author: &str, step: &[&str]) {
    let program = crate::git_credential::git_program().unwrap();
    let done = std::process::Command::new(program)
        .current_dir(repo)
        .envs([
            ("GIT_AUTHOR_NAME", author),
            ("GIT_AUTHOR_EMAIL", "blame@example.invalid"),
            ("GIT_COMMITTER_NAME", author),
            ("GIT_COMMITTER_EMAIL", "blame@example.invalid"),
        ])
        .args(["-c", "core.autocrlf=false"])
        .args(step)
        .output()
        .unwrap();
    assert!(done.status.success(), "{step:?}: {done:?}");
}

fn folder(name: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!("dachsterm-{name}-{} 한글", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).unwrap();
    folder
}

fn spelled(path: &Path) -> &str {
    path.to_str().unwrap()
}

/// Runs this PC's real git; skipped where none is installed.
#[tokio::test]
async fn reads_a_real_files_authors_across_a_rename_and_an_unsaved_commit() {
    let Some(program) = crate::git_credential::git_program() else {
        return;
    };
    let host = GitHost::Native(Some(program));
    let repo = folder("blame");
    git(&repo, "x", &["init", "-q"]);
    std::fs::write(repo.join("a.txt"), "one\ntwo\nthree\n").unwrap();
    git(&repo, "홍길동 🐶", &["add", "a.txt"]);
    git(
        &repo,
        "홍길동 🐶",
        &[
            "commit",
            "-q",
            "--no-gpg-sign",
            "--no-verify",
            "-m",
            "첫 커밋",
        ],
    );
    git(&repo, "Bob", &["mv", "a.txt", "새 이름.txt"]);
    std::fs::write(repo.join("새 이름.txt"), "one\nTWO\nthree\n").unwrap();
    git(
        &repo,
        "Bob",
        &[
            "commit",
            "-q",
            "-a",
            "--no-gpg-sign",
            "--no-verify",
            "-m",
            "rename",
        ],
    );
    std::fs::write(repo.join("새 이름.txt"), "one\nTWO\nthree\nfour\n").unwrap();

    let file = repo.join("새 이름.txt");
    let BlameRead::Blame { root, porcelain } = read(&host, spelled(&file), "utf-8", Stop::never())
        .await
        .unwrap()
    else {
        panic!("no authors");
    };
    assert!(root.ends_with("한글"), "{root}");
    for wanted in [
        "author 홍길동 🐶",
        "summary 첫 커밋",
        "boundary",
        "filename a.txt",
        "author Bob",
        "filename 새 이름.txt",
        "previous ",
        "author Not Committed Yet",
        "\tTWO",
        "\tfour",
    ] {
        assert!(porcelain.contains(wanted), "{wanted:?} in {porcelain}");
    }
    let headers: Vec<&str> = porcelain
        .lines()
        .filter(|line| {
            let bytes = line.as_bytes();
            bytes.len() > 40 && bytes[..40].iter().all(u8::is_ascii_hexdigit) && bytes[40] == b' '
        })
        .map(|line| &line[..40])
        .collect();
    assert_eq!(headers.len(), 4, "{porcelain}");
    assert_eq!(headers[3], ZERO);
    assert_eq!(
        headers[0], headers[2],
        "one and three come from the first commit"
    );

    let new = repo.join("new.txt");
    std::fs::write(&new, "x\n").unwrap();
    let untracked = read(&host, spelled(&new), "utf-8", Stop::never()).await;
    assert_eq!(untracked.unwrap(), BlameRead::Untracked);

    let (signal, stop) = Stop::signal();
    signal.send_replace(true);
    assert_eq!(
        read(&host, spelled(&file), "utf-8", stop).await.unwrap(),
        BlameRead::Stopped
    );
    assert!(read(&host, "a.txt", "utf-8", Stop::never()).await.is_err());
    std::fs::remove_dir_all(&repo).unwrap();
}

#[tokio::test]
async fn a_file_outside_a_repository_and_a_missing_git_are_told_apart() {
    let Some(program) = crate::git_credential::git_program() else {
        return;
    };
    let host = GitHost::Native(Some(program));
    let outside = folder("blame-outside");
    std::fs::write(outside.join("a.txt"), "x\n").unwrap();
    let file = outside.join("a.txt");
    // A temporary folder inside someone's repository is not outside one.
    let inside = git_run(
        &host,
        spelled(&outside),
        &[args(["rev-parse"])],
        Limits {
            timeout: TIMEOUT,
            max_output: 1024,
        },
    )
    .await
    .unwrap();
    if inside.exit != Some(0) {
        let read = read(&host, spelled(&file), "utf-8", Stop::never()).await;
        assert_eq!(read.unwrap(), BlameRead::Outside);
    }
    let missing = read(
        &GitHost::Native(None),
        spelled(&file),
        "utf-8",
        Stop::never(),
    )
    .await;
    assert_eq!(missing.unwrap_err(), GitHost::Native(None).no_git_text());
    std::fs::remove_dir_all(&outside).unwrap();
}
