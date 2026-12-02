//! Finding text inside files on the server (FX.5) against the real OpenSSH fixture: the script
//! picks `rg` or `grep` there, and the app groups the lines by file. Stopping a search, or reaching
//! its limit, must leave no `grep` behind, including one that prints nothing while it reads.
use super::*;
use dachsterm::file_search::{ContentReport, LINE_LIMIT, Pattern, Tool};

type Found = Vec<(String, Vec<(u64, String)>)>;

/// What one search found, relative to `root` and sorted, the tool the server used and the summary.
async fn content(
    manager: &Connections,
    id: &str,
    root: &str,
    text: &str,
    options: Options,
) -> Result<(Found, Option<Tool>, SearchEvent)> {
    let pattern = Pattern::new(text, options)?;
    let mut events = Vec::new();
    let mut report = ContentReport::new(|event| events.push(event));
    let ending = file_search::remote_content(
        manager,
        id,
        root,
        &pattern,
        options,
        Stop::never(),
        &mut report,
    )
    .await?;
    assert_eq!(ending, Ending::Finished);
    let tool = report.used();
    report.finish(false);
    let done = events.pop().ok_or("no summary")?;
    let mut found: Found = events
        .into_iter()
        .flat_map(|event| match event {
            SearchEvent::Matches { files } => files,
            SearchEvent::Tool { .. } => Vec::new(),
            other => panic!("unexpected {other:?}"),
        })
        .map(|file| {
            let lines = file.lines.into_iter().map(|l| (l.line, l.text)).collect();
            (file.path[root.len() + 1..].to_owned(), lines)
        })
        .collect();
    found.sort();
    Ok((found, tool, done))
}

fn paths(found: &Found) -> Vec<&str> {
    found.iter().map(|(path, _)| path.as_str()).collect()
}

fn options(regex: bool, case_sensitive: bool, include_ignored: bool) -> Options {
    Options {
        case_sensitive,
        include_ignored,
        regex,
    }
}

/// `root` is a new folder of the name checks; `big` holds `TREE_FILES` empty files.
pub async fn run(manager: &Arc<Connections>, id: &str, root: &str, big: &str) -> Result<()> {
    let base = format!("{root}/content");
    let many = format!("{root}/content-many");
    let setup = format!(
        "set -e; mkdir -p '{base}/src' '{base}/it'\\''s dir' '{base}/.hidden' '{many}'; \
         cd '{base}'; \
         printf 'let x = a.b(1);\\nNEEDLE 42\\n' > src/a.rs; \
         printf '%s\\n' 'needle it'\\''s a\\b -dash' > src/b.txt; \
         printf '한글 needle\\n' > 'it'\\''s dir/c.txt'; \
         printf 'needle\\n' > .hidden/d.txt; \
         printf 'needle\\000binary\\n' > blob.bin; \
         i=0; while [ $i -lt 5100 ]; do echo limitneedle; i=$((i+1)); done > '{many}/a.txt'"
    );
    shell(manager, id, &setup).await?;

    let (found, tool, done) = content(manager, id, &base, "needle", Options::default()).await?;
    let tool = tool.ok_or("the server named no tool")?;
    assert!(matches!(tool, Tool::Rg | Tool::Grep), "{tool:?}");
    // The hidden and the binary file are left out.
    assert_eq!(paths(&found), ["it's dir/c.txt", "src/a.rs", "src/b.txt"]);
    assert_eq!(found[0].1, [(1, "한글 needle".to_string())]);
    assert_eq!(found[1].1, [(2, "NEEDLE 42".to_string())]);
    assert!(matches!(
        done,
        SearchEvent::Done {
            count: 3,
            lines: 3,
            limited: false,
            ..
        }
    ));
    let (exact, _, _) = content(manager, id, &base, "needle", options(false, true, false)).await?;
    assert!(!paths(&exact).contains(&"src/a.rs"));
    let (regex, _, _) = content(
        manager,
        id,
        &base,
        "NEEDLE [0-9]+",
        options(true, true, false),
    )
    .await?;
    assert_eq!(
        regex,
        [("src/a.rs".to_string(), vec![(2, "NEEDLE 42".to_string())])]
    );
    for text in [r"it's a\b", "-dash", "a.b(1)"] {
        let (one, _, _) = content(manager, id, &base, text, options(false, true, false)).await?;
        assert_eq!(one.len(), 1, "{text}");
    }
    let broken = content(manager, id, &base, "a(", options(true, false, false)).await;
    assert_eq!(
        broken.err().map(|e| e.to_string()).as_deref(),
        Some(file_search::BAD_REGEX.text())
    );
    let (all, _, _) = content(manager, id, &base, "needle", options(false, true, true)).await?;
    assert!(paths(&all).contains(&".hidden/d.txt"));
    assert!(!paths(&all).contains(&"blob.bin"));
    let missing = format!("{base}/none");
    let failed = content(manager, id, &missing, "a", Options::default()).await;
    assert_eq!(
        failed.err().map(|e| e.to_string()).as_deref(),
        Some(file_search::NO_FOLDER.text())
    );
    println!(
        "PASS server content search ({tool:?}): literal, regex and case, quotes and backslashes, hidden files by option, binary file left out"
    );

    // 5,100 lines: the search stops at its limit and leaves no `grep` or `rg` behind.
    let (cut, _, done) = content(manager, id, &many, "limitneedle", Options::default()).await?;
    assert_eq!(cut[0].1.len(), LINE_LIMIT);
    assert!(matches!(
        done,
        SearchEvent::Done {
            lines: LINE_LIMIT,
            limited: true,
            ..
        }
    ));
    none_left(manager, id, "[l]imitneedle").await?;
    println!("PASS server content search stops at 5,000 lines and leaves no grep process");

    // A large tree with no match: the tool writes nothing while it reads, so only the closed
    // channel can end it.
    let word = "zzqxcontent";
    let pattern = Pattern::new(word, Options::default())?;
    let (signal, stop) = Stop::signal();
    let mut report = ContentReport::new(|_| {});
    let searching = file_search::remote_content(
        manager,
        id,
        big,
        &pattern,
        Options::default(),
        stop,
        &mut report,
    );
    // The tool itself, not the check of the pattern that runs before it.
    let seen = format!(
        "^(grep -rnIZ|rg -n --null) .*[{}]{}",
        &word[..1],
        &word[1..]
    );
    let stopping = async {
        for _ in 0..200 {
            if running(manager, id, &seen).await? > 0 {
                signal.send_replace(true);
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        Err::<(), Box<dyn std::error::Error>>("grep was never seen running".into())
    };
    let (ending, seen) = tokio::join!(searching, stopping);
    seen?;
    assert_eq!(
        ending?,
        Ending::Stopped,
        "grep ended before it was stopped; make the tree larger"
    );
    none_left(manager, id, &format!("[{}]{}", &word[..1], &word[1..])).await?;
    println!(
        "PASS stopped server content search leaves no silent grep process ({TREE_FILES} files)"
    );
    Ok(())
}
