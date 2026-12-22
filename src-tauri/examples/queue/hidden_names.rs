//! Names that start with a dot (R2). vsftpd leaves them out of `NLST` and of a plain `LIST`, so an
//! existing `.env` looked absent and was written over.
use super::queue_checks::settled;
use dachsterm::{ftp, sftp::Transfers, ssh::Connections, storage::Store};
use std::{path::PathBuf, sync::Arc, time::Duration};

pub async fn run(
    manager: Arc<Connections>,
    connection: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let local = tempfile::tempdir()?;
    let q = Arc::new(Transfers::default());
    q.recover(Arc::new(Store::open(&local.path().join("queue.db"))?))?;
    let session = manager.ftp_session(connection)?;
    let start = |remote: &str, path: PathBuf, upload, policy: &str| {
        let roots = vec![(remote.to_string(), path)];
        q.enqueue(
            manager.clone(),
            connection.into(),
            roots,
            upload,
            policy,
            false,
        )
        .map(|ids| ids[0].clone())
    };
    let file = |name: &str, text: &[u8]| {
        let path = local.path().join(name);
        std::fs::write(&path, text).unwrap();
        path
    };
    let read = async |remote: &str| {
        let path = local.path().join(uuid::Uuid::new_v4().to_string());
        let id = start(remote, path.clone(), false, "error").unwrap();
        settled(&q, &id).await.unwrap();
        std::fs::read_to_string(path).unwrap_or_default()
    };
    let mut failed = Vec::new();
    let mut check = |what: &str, ok: bool| {
        println!("{} {what}", if ok { "PASS" } else { "FAIL" });
        if !ok {
            failed.push(what.to_string());
        }
    };

    let folder = format!("/숨김 {}", uuid::Uuid::new_v4());
    let env = format!("{folder}/.env");
    let other = format!("{folder}/other.txt");
    ftp::change(&session, "mkdir", &folder, "").await?;
    ftp::change(&session, "mkdir", &format!("{folder}/.config"), "").await?;
    for (remote, text) in [(&env, "kept"), (&other, "other")] {
        let id = start(remote, file("first", text.as_bytes()), true, "error")?;
        settled(&q, &id).await?;
    }
    let listed = ftp::list(&session, &folder).await?.entries;
    let shown = |name: &str| listed.iter().any(|e| e.name == name);
    check(
        "a folder shows its dot files",
        shown(".env") && shown(".config"),
    );
    check("the folder and its parent are not items", listed.len() == 3);

    let id = start(&env, file("second", b"written over"), true, "skip")?;
    settled(&q, &id).await?;
    check(
        "skip keeps an existing dot file",
        read(&env).await == "kept",
    );
    let id = start(&env, file("second", b"written over"), true, "error")?;
    let refused = settled(&q, &id).await?.status == "failed";
    if refused {
        // An unfinished job keeps its destination.
        q.discard(&manager, &id, connection).await?;
    }
    check("an upload on a dot file is refused", refused);
    check("and leaves it alone", read(&env).await == "kept");
    let made = ftp::change(&session, "newfile", &env, "").await;
    check("a new file on a dot file is refused", made.is_err());
    let config = format!("{folder}/.config");
    for (what, target) in [("file", &env), ("folder", &config)] {
        let moved = ftp::change(&session, "rename", &other, target).await;
        check(
            &format!("a rename onto a dot {what} is refused"),
            moved.is_err(),
        );
        if moved.is_ok() {
            ftp::change(&session, "rename", target, &other).await?;
        }
    }
    let free = format!("{folder}/.free");
    ftp::change(&session, "rename", &other, &free).await?;
    ftp::change(&session, "rename", &free, &other).await?;
    check("a free dot name can be used", true);

    let id = start(&env, file("third", b"replaced"), true, "overwrite")?;
    let done = settled(&q, &id).await?.status == "completed";
    check(
        "overwrite replaces a dot file",
        done && read(&env).await == "replaced",
    );

    let copies = format!("{folder}/copies");
    ftp::change(&session, "mkdir", &copies, "").await?;
    let source = format!("{folder}/source");
    ftp::change(&session, "mkdir", &source, "").await?;
    ftp::change(&session, "newfile", &format!("{source}/.inside"), "").await?;
    let copied = ftp::batch(&session, "copy", std::slice::from_ref(&source), &copies).await?;
    let inside = ftp::list(&session, &format!("{copies}/source")).await?;
    let whole = copied.errors.is_empty() && inside.entries.iter().any(|e| e.name == ".inside");
    check("a copied folder has its dot files", whole);
    let removed = ftp::batch(&session, "delete", std::slice::from_ref(&source), "/").await?;
    check(
        "a folder with dot files can be deleted",
        removed.errors.is_empty(),
    );

    // The script looks for what this leaves on the server itself.
    let big = start(
        &format!("{folder}/.big"),
        file("big", &vec![7; 64 * 1024 * 1024]),
        true,
        "error",
    )?;
    tokio::time::timeout(Duration::from_secs(15), async {
        while !q.list().iter().any(|t| t.id == big && t.done > 0) {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    })
    .await?;
    q.control(std::slice::from_ref(&big), "pause")?;
    let paused = settled(&q, &big).await?;
    check("a dot file upload pauses", paused.status == "paused");
    let discarded = q.discard(&manager, &big, connection).await;
    check("its partial file is discarded", discarded.is_ok());
    if failed.is_empty() {
        return Ok(());
    }
    Err(format!("{} checks failed", failed.len()).into())
}
