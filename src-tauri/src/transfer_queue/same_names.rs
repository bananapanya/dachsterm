//! Destinations that are different names on the server and one file on this computer.
//!
//! macOS and Windows drives usually ignore case, and macOS also stores the composed (NFC) and
//! separated (NFD) forms of a name as one. A server keeps all of these apart.
use super::{Node, failure};
use crate::{sftp::Plan, storage::Result};
use std::{collections::HashMap, path::Path};

fn slashed(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}
fn folded(path: &Path) -> String {
    let path = slashed(path);
    if cfg!(target_os = "macos") {
        icu_normalizer::ComposingNormalizerBorrowed::new_nfc()
            .normalize(&path)
            .to_lowercase()
    } else if cfg!(windows) {
        path.to_lowercase()
    } else {
        path
    }
}

/// Two tasks with one key may write the same file, so only one of them may be unfinished.
pub(super) fn target_key(p: &Plan) -> String {
    if p.upload {
        format!("{}:{}", p.destination, p.remote)
    } else {
        folded(&p.local)
    }
}

/// A folder with two equal keys is refused. macOS takes the folder: `written_by_this_task` keeps
/// its files apart, and on a case-sensitive drive they never meet.
pub(super) fn folder_key(p: &Plan) -> String {
    if cfg!(target_os = "macos") && !p.upload {
        slashed(&p.local)
    } else {
        target_key(p)
    }
}

/// For each item, the first one whose destination may be the same file.
pub(super) fn first_of_each_name(nodes: &[Node]) -> Vec<usize> {
    let mut first = HashMap::new();
    nodes
        .iter()
        .enumerate()
        .map(|(i, n)| *first.entry(folded(&n.local)).or_insert(i))
        .collect()
}

/// Whether the file already at this destination came from an earlier file of the same download.
/// Overwriting is meant for the files the user had before, not for these.
pub(super) async fn written_by_this_task(
    nodes: &[Node],
    first: &[usize],
    index: usize,
) -> Result<bool> {
    let (n, earlier) = (&nodes[index], &nodes[first[index]]);
    if n.plan.upload || first[index] == index || earlier.state != "completed" {
        return Ok(false);
    }
    // The drive decides: both paths lead to one file only where it ignores the difference.
    let here = tokio::fs::canonicalize(&n.local).await;
    let there = tokio::fs::canonicalize(&earlier.local).await;
    Ok(here.map_err(failure::disk)? == there.map_err(failure::disk)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(local: &Path, upload: bool) -> Node {
        Node {
            plan: Plan {
                view: Default::default(),
                local: local.into(),
                remote: "/server".into(),
                upload,
                destination: "host".into(),
                source: None,
            },
            directory: false,
            state: "completed".into(),
            local: local.into(),
            remote: "/server".into(),
            target: None,
            prepared: false,
            error: String::new(),
        }
    }

    #[tokio::test]
    async fn only_a_file_of_the_same_download_counts_as_written_here() {
        let dir = tempfile::tempdir().unwrap();
        let path = |name: &str| dir.path().join(name);
        std::fs::write(path("README.md"), "first").unwrap();
        // True on a drive that ignores case, as macOS and Windows have by default.
        let one_file = path("Readme.md").exists();
        if !one_file {
            std::fs::write(path("Readme.md"), "the user's own").unwrap();
        }
        std::fs::write(path("other.txt"), "the user's own").unwrap();
        let mut nodes: Vec<_> = ["README.md", "Readme.md", "other.txt"]
            .map(|name| node(&path(name), false))
            .into();
        let first = first_of_each_name(&nodes);
        assert_eq!(first[2], 2);
        assert_eq!(
            written_by_this_task(&nodes, &first, 1).await.unwrap(),
            one_file
        );
        assert!(!written_by_this_task(&nodes, &first, 0).await.unwrap());
        assert!(!written_by_this_task(&nodes, &first, 2).await.unwrap());
        // Not written yet, so what is there now belongs to the user.
        nodes[0].state = "pending".into();
        assert!(!written_by_this_task(&nodes, &first, 1).await.unwrap());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_tasks_meet_on_case_and_form_but_a_folder_may_hold_both() {
        let dir = Path::new("/tmp/out");
        for (a, b) in [
            ("README.md", "Readme.md"),
            ("\u{ac00}.txt", "\u{1100}\u{1161}.txt"),
        ] {
            let (a, b) = (node(&dir.join(a), false), node(&dir.join(b), false));
            assert_eq!(target_key(&a.plan), target_key(&b.plan));
            assert_ne!(folder_key(&a.plan), folder_key(&b.plan));
        }
    }

    #[test]
    fn uploads_compare_server_names_exactly() {
        let mut a = node(Path::new("/tmp/a"), true);
        let mut b = node(Path::new("/tmp/a"), true);
        a.plan.remote = "/README.md".into();
        b.plan.remote = "/Readme.md".into();
        assert_ne!(target_key(&a.plan), target_key(&b.plan));
        assert_ne!(folder_key(&a.plan), folder_key(&b.plan));
    }
}
