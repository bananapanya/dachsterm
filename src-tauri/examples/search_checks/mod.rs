//! Finding files by name on the server (FX.4) against the real OpenSSH fixture: the server's own
//! `find` walks the folder and the app ranks what comes back. Stopping a search, or reaching its
//! limit, must leave no `find` behind, including one that prints nothing while it walks. The
//! content search (FX.5) is checked in `content.rs`, on the same folders.
use super::*;
mod content;
use dachsterm::file_search::{
    self, Ending, Hit, NAME_LIMIT, Options, Query, Report, SearchEvent, Stop,
};
use russh::ChannelMsg;

/// Files in the tree a silent `find` walks. Large enough that it is still walking when stopped.
const TREE_FILES: usize = 600_000;

/// Fixture setup and checks the app itself never runs, on a channel of their own.
async fn shell(manager: &Connections, id: &str, script: &str) -> Result<String> {
    let mut channel = manager.handle(id)?.channel_open_session().await?;
    channel.exec(true, script).await?;
    let mut out = Vec::new();
    while let Some(message) = channel.wait().await {
        if let ChannelMsg::Data { data } = message {
            out.extend_from_slice(&data);
        }
    }
    Ok(String::from_utf8(out)?)
}

/// What one search found, relative to `root` and sorted, with its summary.
async fn search(
    manager: &Connections,
    id: &str,
    root: &str,
    words: &str,
    options: Options,
) -> Result<(Vec<(u8, String)>, SearchEvent)> {
    let query = Query::new(words, options.case_sensitive)?;
    let mut events = Vec::new();
    let mut report = Report::new(NAME_LIMIT, |event| events.push(event));
    let ending = file_search::remote_names(
        manager,
        id,
        root,
        &query,
        options,
        Stop::never(),
        &mut report,
    )
    .await?;
    assert_eq!(ending, Ending::Finished);
    report.finish(false);
    let done = events.pop().ok_or("no summary")?;
    let mut hits: Vec<(u8, String)> = events
        .into_iter()
        .flat_map(|event| match event {
            SearchEvent::Names { hits } => hits,
            other => panic!("unexpected {other:?}"),
        })
        .map(|Hit { path, rank }| (rank, path[root.len() + 1..].to_owned()))
        .collect();
    hits.sort();
    Ok((hits, done))
}

/// How many processes on the server have `pattern` in their command line.
async fn running(manager: &Connections, id: &str, pattern: &str) -> Result<usize> {
    let count = shell(manager, id, &format!("pgrep -fc '{pattern}'")).await?;
    Ok(count.trim().parse()?)
}

async fn none_left(manager: &Connections, id: &str, pattern: &str) -> Result<()> {
    for _ in 0..40 {
        if running(manager, id, pattern).await? == 0 {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Err(format!("a process matching {pattern} is still running on the server").into())
}

pub async fn run(manager: &Arc<Connections>, id: &str) -> Result<()> {
    let root = format!("/tmp/dachsterm-search-{} 한글", uuid::Uuid::new_v4());
    let files = [
        "src/terminal/launch.ts",
        "src/launch/index.ts",
        "src/launch/index.rs",
        ".cache/launch.ts",
        "src/.hidden/launch.ts",
        "it's [a]*?/launch.ts",
        "보고서/분기 launch 결과.md",
    ];
    let mut setup = format!("set -e; cd /tmp; mkdir -p '{root}'; cd '{root}'");
    for file in files {
        let quoted = format!("'{}'", file.replace('\'', "'\\''"));
        setup.push_str(&format!("; mkdir -p \"$(dirname {quoted})\"; : > {quoted}"));
    }
    shell(manager, id, &setup).await?;

    let (hits, done) = search(manager, id, &root, "LAUNCH ts", Options::default()).await?;
    assert_eq!(
        hits,
        [
            (0, "it's [a]*?/launch.ts".to_string()),
            (0, "src/terminal/launch.ts".to_string()),
            (1, "src/launch/index.ts".to_string()),
        ]
    );
    assert!(matches!(
        done,
        SearchEvent::Done {
            count: 3,
            limited: false,
            skipped: 0,
            ..
        }
    ));
    let (korean, _) = search(manager, id, &root, "분기 결과", Options::default()).await?;
    assert_eq!(korean, [(0, "보고서/분기 launch 결과.md".to_string())]);
    let (glob, _) = search(manager, id, &root, "[a]*?", Options::default()).await?;
    assert_eq!(
        glob.len(),
        1,
        "glob characters in a word are taken literally"
    );
    let all = Options {
        include_ignored: true,
        ..Options::default()
    };
    let (hidden, _) = search(manager, id, &root, "launch ts", all).await?;
    assert_eq!(hidden.len(), 5);
    let missing = format!("{root}/none");
    let failed = search(manager, id, &missing, "a", Options::default()).await;
    assert_eq!(
        failed.err().map(|e| e.to_string()).as_deref(),
        Some(file_search::NO_FOLDER.text())
    );
    println!(
        "PASS server name search: every word, file name first, Korean and glob characters, hidden files by option"
    );

    // 5,100 matches: the search stops at its limit and leaves no `find` behind.
    let many = format!("{root}/many");
    shell(
        manager,
        id,
        &format!(
            "mkdir -p '{many}' && cd '{many}' && i=0; while [ $i -lt 5100 ]; do : > f$i.log; i=$((i+1)); done"
        ),
    )
    .await?;
    let (cut, done) = search(manager, id, &many, "log", Options::default()).await?;
    assert_eq!(cut.len(), NAME_LIMIT);
    assert!(matches!(done, SearchEvent::Done { limited: true, .. }));
    none_left(manager, id, "[f]ind . -name").await?;
    println!("PASS server name search stops at 5,000 names and leaves no find process");

    // A large tree with no match: `find` writes nothing while it walks, so only the closed
    // channel can end it.
    let big = format!("{root}/big");
    shell(
        manager,
        id,
        &format!(
            "python3 -c 'import os,sys\nb=sys.argv[1]\nfor d in range(600):\n p=os.path.join(b,\"d%d\"%d); os.makedirs(p)\n for f in range({}):\n  open(os.path.join(p,\"f%d\"%f),\"w\").close()' '{big}'",
            TREE_FILES / 600
        ),
    )
    .await?;
    let word = "zzqxnone";
    let query = Query::new(word, false)?;
    let (signal, stop) = Stop::signal();
    let mut report = Report::new(NAME_LIMIT, |_| {});
    let searching = file_search::remote_names(
        manager,
        id,
        &big,
        &query,
        Options::default(),
        stop,
        &mut report,
    );
    let stopping = async {
        for _ in 0..200 {
            if running(
                manager,
                id,
                &format!("^find .*[{}]{}", &word[..1], &word[1..]),
            )
            .await?
                > 0
            {
                signal.send_replace(true);
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        Err::<(), Box<dyn std::error::Error>>("find was never seen running".into())
    };
    let (ending, seen) = tokio::join!(searching, stopping);
    seen?;
    assert_eq!(
        ending?,
        Ending::Stopped,
        "find ended before it was stopped; make the tree larger"
    );
    none_left(manager, id, &format!("[{}]{}", &word[..1], &word[1..])).await?;
    println!("PASS stopped server name search leaves no silent find process ({TREE_FILES} files)");

    content::run(manager, id, &root, &big).await?;
    shell(manager, id, &format!("rm -rf '{root}'")).await?;
    Ok(())
}
