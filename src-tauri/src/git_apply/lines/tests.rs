use super::patch::{Refusal, pick};
use super::*;
use crate::git_apply::GitAction;

const HEAD: &str = "diff --git a/f b/f\nindex 1111111..2222222 100644\n--- a/f\n+++ b/f\n";
const PLAIN: &str = "diff --git a/f b/f\n--- a/f\n+++ b/f\n";

fn picked(diff: &str, old: &[[u32; 2]], new: &[[u32; 2]], reverse: bool) -> String {
    let done = pick(diff.as_bytes(), old, new, reverse).unwrap();
    String::from_utf8(done.patch).unwrap()
}

#[test]
fn a_pair_of_an_even_block_is_chosen_alone() {
    let diff = format!("{HEAD}@@ -1,4 +1,4 @@\n a\n-b\n-c\n+B\n+C\n d\n");
    assert_eq!(
        picked(&diff, &[], &[[3, 3]], false),
        format!("{PLAIN}@@ -1,4 +1,4 @@\n a\n b\n-c\n+C\n d\n")
    );
    // Toward the right side: the other pair stays as the right side has it.
    assert_eq!(
        picked(&diff, &[], &[[3, 3]], true),
        format!("{PLAIN}@@ -1,4 +1,4 @@\n a\n B\n-c\n+C\n d\n")
    );
    // A chosen left line picks its pair too.
    assert_eq!(
        picked(&diff, &[[2, 2]], &[], false),
        format!("{PLAIN}@@ -1,4 +1,4 @@\n a\n-b\n+B\n c\n d\n")
    );
}

#[test]
fn an_uneven_block_is_taken_whole_and_then_keeps_the_header() {
    let diff = format!("{HEAD}@@ -1,3 +1,4 @@\n a\n-b\n+B1\n+B2\n c\n");
    assert_eq!(picked(&diff, &[], &[[3, 3]], false), diff);
    assert_eq!(picked(&diff, &[[2, 2]], &[], true), diff);
}

#[test]
fn added_or_removed_lines_alone_can_be_chosen_one_by_one() {
    let diff = format!("{HEAD}@@ -1,2 +1,4 @@\n a\n+x\n+y\n b\n");
    assert_eq!(
        picked(&diff, &[], &[[3, 3]], false),
        format!("{PLAIN}@@ -1,2 +1,3 @@\n a\n+y\n b\n")
    );
    assert_eq!(
        picked(&diff, &[], &[[3, 3]], true),
        format!("{PLAIN}@@ -1,3 +1,4 @@\n a\n x\n+y\n b\n")
    );
    let diff = format!("{HEAD}@@ -1,4 +1,2 @@\n a\n-x\n-y\n b\n");
    assert_eq!(
        picked(&diff, &[[2, 2]], &[], false),
        format!("{PLAIN}@@ -1,4 +1,3 @@\n a\n-x\n y\n b\n")
    );
    assert_eq!(
        picked(&diff, &[[2, 2]], &[], true),
        format!("{PLAIN}@@ -1,3 +1,2 @@\n a\n-x\n b\n")
    );
}

#[test]
fn hunks_left_out_move_the_ones_after_them() {
    let diff =
        format!("{HEAD}@@ -1,3 +1,4 @@\n a\n+n\n b\n c\n@@ -20,3 +21,3 @@\n t\n-u\n+U\n v\n");
    let second = "@@ -20,3 +20,3 @@\n t\n-u\n+U\n v\n";
    assert_eq!(
        picked(&diff, &[], &[[22, 22]], false),
        format!("{PLAIN}{second}")
    );
    assert_eq!(
        picked(&diff, &[], &[[22, 22]], true),
        format!("{PLAIN}@@ -21,3 +21,3 @@\n t\n-u\n+U\n v\n")
    );
    // Both chosen is the whole diff, numbered as Git numbered it.
    assert_eq!(picked(&diff, &[], &[[1, 30]], false), diff);
    assert_eq!(picked(&diff, &[], &[[1, 30]], true), diff);
}

#[test]
fn line_endings_and_other_encodings_stay_as_git_wrote_them() {
    let mut diff = b"diff --git a/f b/f\n--- a/f\n+++ b/f\n".to_vec();
    diff.extend(b"@@ -1,3 +1,3 @@\n a\r\n-\xc7\xd1\r\n+\xb1\xdb\r\n c\n");
    let done = pick(&diff, &[[2, 2]], &[], false).unwrap();
    assert_eq!(done.patch, diff);
    assert!(!done.new_absent);
}

#[test]
fn the_no_newline_mark_stays_with_its_line() {
    let none = "\\ No newline at end of file\n";
    let diff = format!("{HEAD}@@ -1,3 +1,3 @@\n a\n-b\n-c\n{none}+B\n+C\n{none}");
    assert_eq!(
        picked(&diff, &[], &[[3, 3]], false),
        format!("{PLAIN}@@ -1,3 +1,3 @@\n a\n b\n-c\n{none}+C\n{none}")
    );
    assert_eq!(
        picked(&diff, &[], &[[2, 2]], false),
        format!("{PLAIN}@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n{none}")
    );
    assert_eq!(
        picked(&diff, &[], &[[2, 2]], true),
        format!("{PLAIN}@@ -1,3 +1,3 @@\n a\n-b\n+B\n C\n{none}")
    );
}

#[test]
fn a_part_of_a_new_or_deleted_file_becomes_a_change_of_the_file_that_exists() {
    let new = "diff --git a/n b/n\nnew file mode 100644\nindex 0000000..1234567\n\
               --- /dev/null\n+++ b/n\n@@ -0,0 +1,3 @@\n+1\n+2\n+3\n";
    // Into an index without the file: still a new file, of fewer lines.
    assert_eq!(
        picked(new, &[], &[[1, 2]], false),
        "diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n\
         @@ -0,0 +1,2 @@\n+1\n+2\n"
    );
    // Out of an index that has it: Git refuses a new file that "depends on old contents".
    assert_eq!(
        picked(new, &[], &[[1, 1]], true),
        "diff --git a/n b/n\n--- a/n\n+++ b/n\n@@ -1,2 +1,3 @@\n+1\n 2\n 3\n"
    );
    // All of it: the file goes, as unstaging the whole file would.
    assert_eq!(picked(new, &[], &[[1, 3]], true), new);
    let gone = "diff --git a/d b/d\ndeleted file mode 100644\nindex 1234567..0000000\n\
                --- a/d\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-1\n-2\n-3\n";
    assert_eq!(
        picked(gone, &[[2, 2]], &[], false),
        "diff --git a/d b/d\n--- a/d\n+++ b/d\n@@ -1,3 +1,2 @@\n 1\n-2\n 3\n"
    );
    // Back into a working tree without the file: it comes back with that line.
    let back = pick(gone.as_bytes(), &[[2, 2]], &[], true).unwrap();
    assert!(back.new_absent);
    assert_eq!(
        String::from_utf8(back.patch).unwrap(),
        "diff --git a/d b/d\ndeleted file mode 100644\n--- a/d\n+++ /dev/null\n\
         @@ -1,1 +0,0 @@\n-2\n"
    );
}

#[test]
fn names_keep_their_quoting_when_the_header_is_rewritten() {
    let new = "diff --git \"a/\\355\\225\\234 x\" \"b/\\355\\225\\234 x\"\nnew file mode 100644\n\
               --- /dev/null\n+++ \"b/\\355\\225\\234 x\"\n@@ -0,0 +1,2 @@\n+1\n+2\n";
    assert_eq!(
        picked(new, &[], &[[1, 1]], true),
        "diff --git \"a/\\355\\225\\234 x\" \"b/\\355\\225\\234 x\"\n\
         --- \"a/\\355\\225\\234 x\"\n+++ \"b/\\355\\225\\234 x\"\n@@ -1,1 +1,2 @@\n+1\n 2\n"
    );
    // Git ends a name with a space with a tab on these two lines only.
    let spaced = "diff --git a/a b b/a b\nnew file mode 100644\n--- /dev/null\n+++ b/a b\t\n\
                  @@ -0,0 +1,2 @@\n+1\n+2\n";
    assert_eq!(
        picked(spaced, &[], &[[2, 2]], true),
        "diff --git a/a b b/a b\n--- a/a b\t\n+++ b/a b\t\n@@ -1,1 +1,2 @@\n 1\n+2\n"
    );
}

#[test]
fn a_rename_is_kept_and_only_its_lines_change() {
    let diff = "diff --git a/old b/new\nsimilarity index 90%\nrename from old\nrename to new\n\
                index 1111111..2222222 100644\n--- a/old\n+++ b/new\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n";
    assert_eq!(
        picked(diff, &[[1, 1]], &[], true),
        "diff --git a/new b/new\n--- a/new\n+++ b/new\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n"
    );
}

#[test]
fn a_mode_change_is_left_out_and_blank_context_gets_its_space() {
    let diff = "diff --git a/f b/f\nold mode 100644\nnew mode 100755\nindex 1..2\n--- a/f\n+++ b/f\n\
                @@ -1,3 +1,3 @@\n a\n\n-b\n+B\n";
    assert_eq!(
        picked(diff, &[], &[[3, 3]], false),
        "diff --git a/f b/f\nindex 1..2\n--- a/f\n+++ b/f\n@@ -1,3 +1,3 @@\n a\n \n-b\n+B\n"
    );
}

#[test]
fn what_has_no_lines_to_choose_is_refused() {
    let refused = |diff: &str, old: &[[u32; 2]]| pick(diff.as_bytes(), old, &[], false).err();
    assert_eq!(refused("", &[[1, 1]]), Some(Refusal::NoLines));
    let binary = "diff --git a/f b/f\nindex 1..2 100644\nBinary files a/f and b/f differ\n";
    assert_eq!(refused(binary, &[[1, 1]]), Some(Refusal::Binary));
    let mode = "diff --git a/f b/f\nold mode 100644\nnew mode 100755\n";
    assert_eq!(refused(mode, &[[1, 1]]), Some(Refusal::NoLines));
    let hunk = "@@ -1 +1 @@\n-a\n+b\n";
    let two = format!("{HEAD}{hunk}diff --git a/g b/g\n--- a/g\n+++ b/g\n{hunk}");
    assert_eq!(refused(&two, &[[1, 1]]), Some(Refusal::Unsupported));
    let module = format!("diff --git a/m b/m\nindex 1..2 160000\n--- a/m\n+++ b/m\n{hunk}");
    assert_eq!(refused(&module, &[[1, 1]]), Some(Refusal::Unsupported));
    let copy = format!("diff --git a/f b/g\ncopy from f\ncopy to g\n--- a/f\n+++ b/g\n{hunk}");
    assert_eq!(refused(&copy, &[[1, 1]]), Some(Refusal::Unsupported));
    assert_eq!(
        refused(&format!("{HEAD}{hunk}"), &[[5, 9]]),
        Some(Refusal::NoLines)
    );
    let short = format!("{HEAD}@@ -1,3 +1,3 @@\n a\n-b\n");
    assert_eq!(refused(&short, &[[2, 2]]), Some(Refusal::Unsupported));
}

fn choice(op: LineOp, old: &[[u32; 2]], new: &[[u32; 2]]) -> LineChoice {
    LineChoice {
        path: "f.txt".into(),
        old_path: None,
        op,
        untracked: false,
        old: old.to_vec(),
        new: new.to_vec(),
        seen: Seen {
            original: Some("h".into()),
            modified: Some("h".into()),
        },
    }
}

#[test]
fn reads_the_choice_from_the_window_and_checks_it() {
    let read: GitAction = serde_json::from_str(
        r#"{"kind":"lines","path":"f.txt","oldPath":null,"op":"stage","untracked":false,
            "old":[],"new":[[2,3]],"seen":{"original":"h","modified":"h"}}"#,
    )
    .unwrap();
    assert_eq!(
        read,
        GitAction::Lines(choice(LineOp::Stage, &[], &[[2, 3]]))
    );
    assert!(check(&choice(LineOp::Stage, &[], &[[2, 3]])).is_ok());
    for bad in [
        choice(LineOp::Stage, &[], &[]),
        choice(LineOp::Stage, &[[0, 1]], &[]),
        choice(LineOp::Stage, &[[3, 2]], &[]),
        choice(LineOp::Stage, &[[1, MAX_LINE + 1]], &[]),
        choice(LineOp::Stage, &vec![[1, 1]; MAX_RANGES + 1], &[]),
        LineChoice {
            untracked: true,
            ..choice(LineOp::Unstage, &[[1, 1]], &[])
        },
        LineChoice {
            untracked: true,
            ..choice(LineOp::Discard, &[[1, 1]], &[])
        },
        LineChoice {
            old_path: Some("g".into()),
            ..choice(LineOp::Stage, &[[1, 1]], &[])
        },
        LineChoice {
            path: "../f".into(),
            ..choice(LineOp::Stage, &[[1, 1]], &[])
        },
        LineChoice {
            path: "/etc/passwd".into(),
            ..choice(LineOp::Stage, &[[1, 1]], &[])
        },
        LineChoice {
            seen: Seen {
                original: Some("x".repeat(MAX_HASH + 1)),
                modified: None,
            },
            ..choice(LineOp::Stage, &[[1, 1]], &[])
        },
    ] {
        assert!(check(&bad).is_err(), "{bad:?}");
    }
    // Every path goes after `--`, and a rename pairs HEAD's name with the index's.
    let renamed = LineChoice {
        old_path: Some("-old".into()),
        path: "-new".into(),
        ..choice(LineOp::Unstage, &[[1, 1]], &[])
    };
    let command = diff_command(&renamed);
    assert_eq!(command[command.len() - 4..], ["-M", "--", "-old", "-new"]);
    assert!(command.contains(&"--cached".to_string()));
    let command = diff_command(&choice(LineOp::Discard, &[[1, 1]], &[]));
    assert_eq!(
        command[command.len() - 3..],
        ["--no-renames", "--", "f.txt"]
    );
}

#[test]
fn the_window_is_told_when_a_side_is_not_what_it_showed() {
    let text = |hash: &str| Side::Text {
        text: String::new(),
        encoding: "utf-8".into(),
        lossy: false,
        hash: hash.into(),
    };
    assert_eq!(differs(&text("a"), &Some("a".into())), None);
    assert_eq!(differs(&Side::Absent, &None), None);
    assert_eq!(
        differs(&text("a"), &Some("b".into())),
        Some(FailReason::Changed)
    );
    assert_eq!(
        differs(&Side::Absent, &Some("a".into())),
        Some(FailReason::Changed)
    );
    assert_eq!(differs(&text("a"), &None), Some(FailReason::Changed));
    assert_eq!(
        differs(&Side::Binary { format: "x".into() }, &None),
        Some(FailReason::Binary)
    );
}

/// How a scenario reaches the repository's files, here or inside WSL.
pub(crate) struct Files<'a> {
    pub write: &'a dyn Fn(&str, &[u8]),
    pub read: &'a dyn Fn(&str) -> Option<Vec<u8>>,
}

async fn git(host: &GitHost, root: &str, command: &[&str]) -> Vec<u8> {
    let command: Vec<String> = command.iter().map(|part| part.to_string()).collect();
    let output = git_run(host, root, std::slice::from_ref(&command), DIFF_LIMITS)
        .await
        .unwrap();
    assert_eq!(
        output.exit,
        Some(0),
        "{command:?}: {:?}",
        String::from_utf8_lossy(&output.stderr)
    );
    output.stdout
}

async fn index(host: &GitHost, root: &str, path: &str) -> Option<Vec<u8>> {
    let command = vec!["cat-file".into(), "blob".into(), format!(":{path}")];
    let output = git_run(host, root, &[command], DIFF_LIMITS).await.unwrap();
    (output.exit == Some(0)).then_some(output.stdout)
}

async fn lines(
    host: &GitHost,
    root: &str,
    choice: &LineChoice,
) -> std::result::Result<Vec<String>, FailReason> {
    match apply(host, root, choice).await.unwrap() {
        GitApplyResult::Done { commands } => Ok(commands),
        GitApplyResult::Failed { reason, .. } => Err(reason),
        GitApplyResult::Paused { .. } => unreachable!("chosen lines never start a merge"),
    }
}

fn on(path: &str, op: LineOp, old: &[[u32; 2]], new: &[[u32; 2]]) -> LineChoice {
    LineChoice {
        path: path.into(),
        ..choice(op, old, new)
    }
}

async fn commit(host: &GitHost, root: &str, files: &Files<'_>, path: &str, bytes: &[u8]) {
    (files.write)(path, bytes);
    git(host, root, &["add", "--", path]).await;
    git(host, root, &["commit", "-q", "-m", path]).await;
}

/// Stage, unstage and discard of chosen lines, each result read back byte for byte.
pub(crate) async fn lines_scenario(host: &GitHost, root: &str, files: &Files<'_>) {
    for (key, value) in [
        ("user.name", "probe"),
        ("user.email", "probe@example.invalid"),
        ("commit.gpgsign", "false"),
        ("core.autocrlf", "false"),
        // Would change or refuse the lines without `--whitespace=nowarn`.
        ("apply.whitespace", "fix"),
    ] {
        git(host, root, &["config", key, value]).await;
    }
    let base: Vec<u8> = (1..=20)
        .flat_map(|n| format!("line {n} \n").into_bytes())
        .collect();
    commit(host, root, files, "a.txt", &base).await;
    let swap = |bytes: &[u8], from: &str, to: &str| {
        String::from_utf8(bytes.to_vec())
            .unwrap()
            .replacen(from, to, 1)
            .into_bytes()
    };
    let changed = swap(&swap(&base, "line 2 ", "LINE 2 "), "line 18 ", "LINE 18 ");
    (files.write)("a.txt", &changed);
    // Line 2 only: line 18 stays out of the index.
    let shown = lines(host, root, &on("a.txt", LineOp::Stage, &[], &[[2, 2]]))
        .await
        .unwrap();
    assert_eq!(
        shown,
        [
            "git apply --cached --whitespace=nowarn --check -",
            "git apply --cached --whitespace=nowarn -"
        ]
    );
    assert_eq!(
        index(host, root, "a.txt").await.unwrap(),
        swap(&base, "line 2 ", "LINE 2 ")
    );
    // Back out of the index, from the HEAD side's numbers.
    lines(host, root, &on("a.txt", LineOp::Unstage, &[[2, 2]], &[]))
        .await
        .unwrap();
    assert_eq!(index(host, root, "a.txt").await.unwrap(), base);
    // Line 18 thrown away in the working tree; line 2 stays.
    lines(host, root, &on("a.txt", LineOp::Discard, &[], &[[18, 18]]))
        .await
        .unwrap();
    assert_eq!(
        (files.read)("a.txt").unwrap(),
        swap(&base, "line 2 ", "LINE 2 ")
    );
    // Lines with no change in them.
    assert_eq!(
        lines(host, root, &on("a.txt", LineOp::Stage, &[], &[[10, 12]])).await,
        Err(FailReason::NoLines)
    );

    // CRLF and CP949 bytes reach the index as they are.
    let crlf = b"one\r\n\xc7\xd1\xb1\xdb\r\nthree\r\nfour\r\n".to_vec();
    commit(host, root, files, "c.txt", &crlf).await;
    (files.write)("c.txt", b"ONE\r\n\xb1\xdb\xc7\xd1\r\nthree\r\nfour\r\n");
    lines(host, root, &on("c.txt", LineOp::Stage, &[], &[[2, 2]]))
        .await
        .unwrap();
    assert_eq!(
        index(host, root, "c.txt").await.unwrap(),
        b"one\r\n\xb1\xdb\xc7\xd1\r\nthree\r\nfour\r\n"
    );

    // The last line without a newline.
    commit(host, root, files, "e.txt", b"a\nb\nc").await;
    (files.write)("e.txt", b"a\nB\nC");
    lines(host, root, &on("e.txt", LineOp::Stage, &[], &[[3, 3]]))
        .await
        .unwrap();
    assert_eq!(index(host, root, "e.txt").await.unwrap(), b"a\nb\nC");
    lines(host, root, &on("e.txt", LineOp::Discard, &[], &[[2, 2]]))
        .await
        .unwrap();
    assert_eq!((files.read)("e.txt").unwrap(), b"a\nb\nC");

    // With `autocrlf=true` the index holds LF and the working tree keeps its CRLF.
    git(host, root, &["config", "core.autocrlf", "true"]).await;
    commit(
        host,
        root,
        files,
        "w.txt",
        b"1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n7\r\n8\r\n",
    )
    .await;
    (files.write)("w.txt", b"1\r\nTWO\r\n3\r\n4\r\n5\r\n6\r\nSEVEN\r\n8\r\n");
    lines(host, root, &on("w.txt", LineOp::Stage, &[], &[[2, 2]]))
        .await
        .unwrap();
    assert_eq!(
        index(host, root, "w.txt").await.unwrap(),
        b"1\nTWO\n3\n4\n5\n6\n7\n8\n"
    );
    lines(host, root, &on("w.txt", LineOp::Discard, &[], &[[7, 7]]))
        .await
        .unwrap();
    assert_eq!(
        (files.read)("w.txt").unwrap(),
        b"1\r\nTWO\r\n3\r\n4\r\n5\r\n6\r\n7\r\n8\r\n"
    );
    // `input` would write the whole file back with LF: refused, nothing written.
    git(host, root, &["config", "core.autocrlf", "input"]).await;
    (files.write)("w.txt", b"1\r\nTWO\r\n3\r\n4\r\n5\r\n6\r\nSEVEN\r\n8\r\n");
    assert_eq!(
        lines(host, root, &on("w.txt", LineOp::Discard, &[], &[[7, 7]])).await,
        Err(FailReason::LineEndings)
    );
    assert_eq!(
        (files.read)("w.txt").unwrap(),
        b"1\r\nTWO\r\n3\r\n4\r\n5\r\n6\r\nSEVEN\r\n8\r\n"
    );
    git(host, root, &["config", "core.autocrlf", "false"]).await;

    // Binary and filtered files have no lines of their own to choose.
    commit(host, root, files, "b.bin", b"\0one\n").await;
    (files.write)("b.bin", b"\0two\n");
    assert_eq!(
        lines(
            host,
            root,
            &on("b.bin", LineOp::Stage, &[[1, 1]], &[[1, 1]])
        )
        .await,
        Err(FailReason::Binary)
    );
    commit(host, root, files, ".gitattributes", b"*.lfs filter=probe\n").await;
    commit(host, root, files, "f.lfs", b"a\n").await;
    (files.write)("f.lfs", b"b\n");
    assert_eq!(
        lines(
            host,
            root,
            &on("f.lfs", LineOp::Stage, &[[1, 1]], &[[1, 1]])
        )
        .await,
        Err(FailReason::Filtered)
    );

    // An untracked file gets only its chosen lines, and stays untracked when that fails.
    (files.write)("n.txt", b"1\n2\n3\n4\n");
    let untracked = |new: &[[u32; 2]]| LineChoice {
        untracked: true,
        ..on("n.txt", LineOp::Stage, &[], new)
    };
    assert_eq!(
        lines(host, root, &untracked(&[[9, 9]])).await,
        Err(FailReason::NoLines)
    );
    assert_eq!(index(host, root, "n.txt").await, None);
    let shown = lines(host, root, &untracked(&[[1, 1], [3, 3]]))
        .await
        .unwrap();
    assert_eq!(shown[0], "git add -N -- n.txt");
    assert_eq!(index(host, root, "n.txt").await.unwrap(), b"1\n3\n");
    // Out of a staged new file again, one line.
    lines(host, root, &on("n.txt", LineOp::Unstage, &[], &[[1, 1]]))
        .await
        .unwrap();
    assert_eq!(index(host, root, "n.txt").await.unwrap(), b"3\n");
    // Now in the index, so a window that still calls it untracked is out of date, and a failure
    // must not take the staged entry out.
    assert_eq!(
        lines(host, root, &untracked(&[[9, 9]])).await,
        Err(FailReason::Changed)
    );
    assert_eq!(index(host, root, "n.txt").await.unwrap(), b"3\n");

    // A patch that no longer fits changes nothing.
    commit(host, root, files, "s.txt", b"a\nb\n").await;
    (files.write)("s.txt", b"a\nB\n");
    let diff = git(host, root, &["diff", "--", "s.txt"]).await;
    let stale = patch::pick(&diff, &[[2, 2]], &[[2, 2]], false)
        .unwrap()
        .patch;
    (files.write)("s.txt", b"x\ny\n");
    git(host, root, &["add", "--", "s.txt"]).await;
    let mut run = Run {
        host,
        root,
        commands: Vec::new(),
    };
    assert!(matches!(
        apply_patch(&mut run, LineOp::Stage, &stale).await,
        Err(Stop::Answer(GitApplyResult::Failed {
            reason: FailReason::Git,
            ..
        }))
    ));
    assert_eq!(run.commands.len(), 1, "only the check ran");
    assert_eq!(index(host, root, "s.txt").await.unwrap(), b"x\ny\n");
}

#[tokio::test]
async fn chosen_lines_on_a_real_repository_of_this_pc() {
    if !crate::git_apply::tests::has_git() {
        return;
    }
    let (host, repo, root) = crate::git_apply::tests::native_repo("lines");
    let write = |name: &str, bytes: &[u8]| std::fs::write(repo.join(name), bytes).unwrap();
    let read = |name: &str| std::fs::read(repo.join(name)).ok();
    lines_scenario(
        &host,
        &root,
        &Files {
            write: &write,
            read: &read,
        },
    )
    .await;
    std::fs::remove_dir_all(&repo).unwrap();
}

/// Needs a WSL distribution with git: `DACHSTERM_WSL=<name> cargo test ... -- --ignored`.
#[cfg(windows)]
#[tokio::test]
#[ignore]
async fn chosen_lines_on_a_real_repository_inside_wsl() {
    use std::io::Write;
    let name = std::env::var("DACHSTERM_WSL").expect("DACHSTERM_WSL");
    let wsl = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap())
        .join("System32")
        .join("wsl.exe");
    let mut target = crate::local::Target::for_test(&format!("wsl:{name}"), "wsl");
    target.program = wsl.clone();
    let folder = format!("/tmp/dachsterm lines {} it's", std::process::id());
    let sh = |script: &str, extra: &[&str], input: Option<&[u8]>| {
        let mut command = std::process::Command::new(&wsl);
        command.args(["--distribution", &name, "--exec", "sh", "-c", script, "sh"]);
        command.args(extra);
        command
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        let mut child = command.spawn().unwrap();
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(input.unwrap_or_default()).unwrap();
        drop(stdin);
        child.wait_with_output().unwrap()
    };
    let made = sh(
        "rm -rf \"$1\"; mkdir -p \"$1\" && cd \"$1\" && git init -q -b main",
        &[&folder],
        None,
    );
    assert!(made.status.success(), "{made:?}");
    let write = |file: &str, bytes: &[u8]| {
        let done = sh("cat > \"$1/$2\"", &[&folder, file], Some(bytes));
        assert!(done.status.success(), "{done:?}");
    };
    let read = |file: &str| {
        let done = sh("cat -- \"$1/$2\"", &[&folder, file], None);
        done.status.success().then_some(done.stdout)
    };
    let host = GitHost::local(target).await.unwrap();
    lines_scenario(
        &host,
        &folder,
        &Files {
            write: &write,
            read: &read,
        },
    )
    .await;
    sh("rm -rf \"$1\"", &[&folder], None);
}
