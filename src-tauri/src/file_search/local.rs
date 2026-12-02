//! Names under a folder of this computer, by the parallel walk of the `ignore` crate: a walk in
//! order took over 0.3 seconds to the first rare name in a large tree, the parallel one a few
//! milliseconds. `.gitignore` rules and hidden names are skipped unless the user includes them.
//! The content search walks the same way (`content_local.rs`).
use super::{Ending, Hit, NO_FOLDER, Query, Report, SearchEvent, Stop};
use crate::storage::Result;
use ignore::{WalkBuilder, WalkState};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
};

/// What one walker thread makes of an entry.
pub(super) enum Found<T> {
    Hit(T),
    /// A folder or a file that could not be read, or a name that is not text.
    Skipped,
}

/// Where the walk's finds go, one at a time and in order, on the thread that started it.
pub(super) trait Collect<T> {
    /// False once the limit is reached and nothing more is wanted.
    fn take(&mut self, item: T) -> bool;
    fn skip(&mut self);
    /// Lets what waited long enough go to the window.
    fn tick(&mut self);
}

impl<F: FnMut(SearchEvent)> Collect<Hit> for Report<F> {
    fn take(&mut self, hit: Hit) -> bool {
        self.add(hit)
    }
    fn skip(&mut self) {
        Report::skip(self, 1);
    }
    fn tick(&mut self) {
        Report::tick(self);
    }
}

/// The path below `root` with `/` between its parts, as the words are matched against.
fn relative(root: &Path, path: &Path) -> Option<String> {
    let parts: Option<Vec<&str>> = path
        .strip_prefix(root)
        .ok()?
        .components()
        .map(|part| part.as_os_str().to_str())
        .collect();
    Some(parts?.join("/"))
}

/// What the name search makes of an entry.
fn found(root: &Path, query: &Query, entry: ignore::DirEntry) -> Option<Found<Hit>> {
    if !entry.file_type().is_some_and(|kind| kind.is_file()) {
        return None;
    }
    let (Some(relative), Some(path)) = (relative(root, entry.path()), entry.path().to_str()) else {
        return Some(Found::Skipped);
    };
    let rank = query.rank(&relative)?;
    Some(Found::Hit(Hit {
        path: path.to_owned(),
        rank,
    }))
}

pub fn names<F: FnMut(SearchEvent)>(
    root: &Path,
    query: &Query,
    include_ignored: bool,
    stop: &Stop,
    report: &mut Report<F>,
) -> Result<Ending> {
    walk(
        root,
        include_ignored,
        stop,
        || |entry| found(root, query, entry),
        report,
    )
}

/// Walks the files under `root` on the walk's own threads and hands what they find to `collect`.
/// `look` makes each thread's way of looking at an entry. Links are not followed.
pub(super) fn walk<T, L>(
    root: &Path,
    include_ignored: bool,
    stop: &Stop,
    look: impl Fn() -> L + Sync,
    collect: &mut impl Collect<T>,
) -> Result<Ending>
where
    T: Send,
    L: FnMut(ignore::DirEntry) -> Option<Found<T>> + Send,
{
    if !std::fs::metadata(root).is_ok_and(|meta| meta.is_dir()) {
        return Err(NO_FOLDER.into());
    }
    let walker = WalkBuilder::new(root)
        .standard_filters(!include_ignored)
        .follow_links(false)
        .build_parallel();
    let (sender, receiver) = mpsc::sync_channel::<Found<T>>(1024);
    let full = AtomicBool::new(false);
    std::thread::scope(|scope| {
        let (full, look) = (&full, &look);
        scope.spawn(move || {
            walker.run(|| {
                let sender = sender.clone();
                let mut look = look();
                Box::new(move |entry| {
                    if full.load(Ordering::Relaxed) || stop.asked() {
                        return WalkState::Quit;
                    }
                    let item = match entry {
                        Ok(entry) => look(entry),
                        Err(_) => Some(Found::Skipped),
                    };
                    match item.map(|item| sender.send(item)) {
                        Some(Err(_)) => WalkState::Quit,
                        _ => WalkState::Continue,
                    }
                })
            });
        });
        loop {
            match receiver.recv_timeout(super::BATCH_WAIT) {
                Ok(Found::Hit(item)) => {
                    if !collect.take(item) {
                        full.store(true, Ordering::Relaxed);
                        // Dropping the receiver lets every walker thread see the end at once.
                        break;
                    }
                }
                Ok(Found::Skipped) => collect.skip(),
                Err(mpsc::RecvTimeoutError::Timeout) => collect.tick(),
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        drop(receiver);
    });
    Ok(if stop.asked() {
        Ending::Stopped
    } else {
        Ending::Finished
    })
}

#[cfg(test)]
mod tests {
    use super::super::{NAME_LIMIT, Query, Report, SearchEvent, Stop};
    use super::*;
    use std::fs;

    struct Tree(tempfile::TempDir);

    impl Tree {
        fn new(files: &[&str]) -> Self {
            let tree = Self(tempfile::tempdir().unwrap());
            for file in files {
                tree.file(file);
            }
            tree
        }
        fn file(&self, relative: &str) {
            let path = self.0.path().join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"x").unwrap();
        }
        fn root(&self) -> &Path {
            self.0.path()
        }
    }

    /// The relative paths found, by rank and then name, and the summary.
    fn search(
        tree: &Tree,
        words: &str,
        include: bool,
        limit: usize,
    ) -> (Vec<(u8, String)>, SearchEvent) {
        let query = Query::new(words, false).unwrap();
        let mut events = Vec::new();
        let mut report = Report::new(limit, |event| events.push(event));
        let ending = names(tree.root(), &query, include, &Stop::never(), &mut report).unwrap();
        assert_eq!(ending, Ending::Finished);
        report.finish(!include);
        let done = events.pop().unwrap();
        let root = tree.root().to_str().unwrap().to_owned();
        let mut hits: Vec<(u8, String)> = events
            .into_iter()
            .flat_map(|event| match event {
                SearchEvent::Names { hits } => hits,
                other => panic!("unexpected {other:?}"),
            })
            .map(|hit| {
                let path = hit.path.strip_prefix(&root).unwrap();
                (
                    hit.rank,
                    path.trim_start_matches(['/', '\\']).replace('\\', "/"),
                )
            })
            .collect();
        hits.sort();
        (hits, done)
    }

    #[test]
    fn finds_every_word_and_ranks_the_file_name_first() {
        let tree = Tree::new(&[
            "src/terminal/launch.ts",
            "src/launch/index.ts",
            "src/launch/index.rs",
            "docs/launch.md",
        ]);
        let (hits, done) = search(&tree, "launch ts", false, NAME_LIMIT);
        assert_eq!(
            hits,
            [
                (0, "src/terminal/launch.ts".to_string()),
                (1, "src/launch/index.ts".to_string()),
            ]
        );
        assert!(matches!(
            done,
            SearchEvent::Done {
                count: 2,
                limited: false,
                ..
            }
        ));
    }

    #[test]
    fn a_decomposed_korean_name_is_found_by_what_is_typed() {
        let nfd = "\u{1112}\u{1161}\u{11ab}\u{1100}\u{1173}\u{11af}";
        let tree = Tree::new(&[&format!("문서/{nfd} 보고서.txt"), "other.txt"]);
        let (hits, _) = search(&tree, "한글 보고서", false, NAME_LIMIT);
        assert_eq!(hits.len(), 1);
        // The path stays as the file system spells it, so the file can be opened.
        assert!(hits[0].1.ends_with(&format!("{nfd} 보고서.txt")));
    }

    #[test]
    fn hidden_and_ignored_files_are_left_out_unless_included() {
        let tree = Tree::new(&[
            "app/main.rs",
            "app/.hidden/main.rs",
            "app/.main.rs",
            "target/debug/main.rs",
        ]);
        // `.gitignore` applies inside a Git repository, as it does for git and rg.
        fs::create_dir(tree.root().join(".git")).unwrap();
        fs::write(tree.root().join(".gitignore"), "target/\n").unwrap();
        let (hits, done) = search(&tree, "main", false, NAME_LIMIT);
        assert_eq!(hits, [(0, "app/main.rs".to_string())]);
        assert!(matches!(
            done,
            SearchEvent::Done {
                gitignore: true,
                ..
            }
        ));
        let (all, done) = search(&tree, "main", true, NAME_LIMIT);
        let all: Vec<&str> = all.iter().map(|(_, path)| path.as_str()).collect();
        assert_eq!(
            all,
            [
                "app/.hidden/main.rs",
                "app/.main.rs",
                "app/main.rs",
                "target/debug/main.rs"
            ]
        );
        assert!(matches!(
            done,
            SearchEvent::Done {
                gitignore: false,
                ..
            }
        ));
    }

    #[test]
    fn stops_at_the_limit_and_says_so() {
        let files: Vec<String> = (0..50).map(|i| format!("d{}/f{i}.log", i % 5)).collect();
        let tree = Tree::new(&files.iter().map(String::as_str).collect::<Vec<_>>());
        let (hits, done) = search(&tree, "log", false, 20);
        assert_eq!(hits.len(), 20);
        assert!(matches!(
            done,
            SearchEvent::Done {
                count: 20,
                limited: true,
                ..
            }
        ));
    }

    #[test]
    fn a_stopped_search_reports_nothing_more() {
        let tree = Tree::new(&["a.txt", "b.txt"]);
        let (signal, stop) = Stop::signal();
        signal.send_replace(true);
        let query = Query::new("txt", false).unwrap();
        let mut events = Vec::new();
        let mut report = Report::new(NAME_LIMIT, |event| events.push(event));
        let ending = names(tree.root(), &query, false, &stop, &mut report).unwrap();
        assert_eq!(ending, Ending::Stopped);
        drop(report);
        assert!(events.is_empty());
    }

    #[test]
    fn a_missing_folder_or_a_file_is_refused() {
        let tree = Tree::new(&["a.txt"]);
        let query = Query::new("a", false).unwrap();
        let mut report = Report::new(NAME_LIMIT, |_| {});
        for root in [tree.root().join("none"), tree.root().join("a.txt")] {
            let refused = names(&root, &query, false, &Stop::never(), &mut report);
            assert_eq!(refused.err().as_deref(), Some(NO_FOLDER.text()));
        }
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_folder_is_counted_and_the_rest_is_searched() {
        use std::os::unix::fs::PermissionsExt;
        let tree = Tree::new(&["open/a.txt", "closed/b.txt"]);
        let closed = tree.root().join("closed");
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o000)).unwrap();
        // Root reads any folder; the test then has nothing to count.
        let readable = fs::read_dir(&closed).is_ok();
        let (hits, done) = search(&tree, "txt", false, NAME_LIMIT);
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o755)).unwrap();
        if readable {
            return;
        }
        assert_eq!(hits, [(0, "open/a.txt".to_string())]);
        assert!(matches!(done, SearchEvent::Done { skipped: 1, .. }));
    }
}
