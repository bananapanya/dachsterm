//! Names a server keeps apart and a macOS or Windows drive does not (R3): `README.md` next to
//! `Readme.md`, and the composed and separated forms of one Korean name.
use super::queue_checks::{completed, settled};
use dachsterm::{sftp::Transfers, ssh::Connections, storage::Store};
use std::{collections::BTreeSet, path::Path, sync::Arc};

const NAMES: [&str; 4] = [
    "README.md",
    "Readme.md",
    "\u{d55c}\u{ae00}.txt",
    "\u{1112}\u{1161}\u{11ab}\u{1100}\u{1173}\u{11af}.txt",
];

fn contents(dir: &Path) -> BTreeSet<String> {
    std::fs::read_dir(dir)
        .unwrap()
        .map(|item| std::fs::read_to_string(item.unwrap().path()).unwrap())
        .collect()
}

pub async fn run(
    manager: Arc<Connections>,
    connection: &str,
    parent: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let local = tempfile::tempdir()?;
    let q = Arc::new(Transfers::default());
    q.recover(Arc::new(Store::open(&local.path().join("queue.db"))?))?;
    let start = |roots: Vec<(String, std::path::PathBuf)>, upload, policy: &str| {
        q.enqueue(
            manager.clone(),
            connection.into(),
            roots,
            upload,
            policy,
            false,
        )
    };
    let empty = local.path().join("empty");
    std::fs::create_dir(&empty)?;
    let remote = format!("{parent}/same-names-{}", uuid::Uuid::new_v4());
    completed(&q, &start(vec![(remote.clone(), empty)], true, "error")?[0]).await?;
    // "error" proves the server keeps the four apart: a name it already had would fail.
    for (i, name) in NAMES.iter().enumerate() {
        let source = local.path().join(format!("source {i}"));
        std::fs::write(&source, format!("content {i}"))?;
        let up = start(vec![(format!("{remote}/{name}"), source)], true, "error")?;
        completed(&q, &up[0]).await?;
    }
    let all: BTreeSet<String> = (0..NAMES.len()).map(|i| format!("content {i}")).collect();

    let out = local.path().join("out");
    std::fs::create_dir(&out)?;
    std::fs::write(out.join(NAMES[0]), "the user's older copy")?;
    let down = start(vec![(remote.clone(), out.clone())], false, "overwrite")?;
    if cfg!(windows) {
        // Windows refuses such a folder before the first file.
        assert_eq!(settled(&q, &down[0]).await?.status, "failed");
        assert_eq!(contents(&out), ["the user's older copy".to_string()].into());
    } else {
        completed(&q, &down[0]).await?;
        assert_eq!(contents(&out), all, "a downloaded file replaced another");
        assert_eq!(std::fs::read_to_string(out.join(NAMES[0]))?, "content 0");
    }

    // Selected one by one they are separate tasks, which may run at the same time.
    let apart = local.path().join("apart");
    std::fs::create_dir(&apart)?;
    for pair in [[0, 1], [2, 3]] {
        let roots = pair.map(|i| (format!("{remote}/{}", NAMES[i]), apart.join(NAMES[i])));
        let started = start(roots.to_vec(), false, "overwrite");
        if cfg!(target_os = "macos") || cfg!(windows) && pair[0] == 0 {
            assert!(started.is_err(), "two tasks share one destination");
        }
    }
    println!("PASS queue names that differ only by case or Unicode form never replace each other");
    Ok(())
}
