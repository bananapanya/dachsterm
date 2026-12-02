//! Finding text in the files under a folder of this computer. The walk is the name search's (same
//! `.gitignore` and hidden-name rules); each walker thread reads files with its own searcher. A
//! binary file is dropped at its first NUL, and UTF-16 with a BOM is read as text. Other encodings
//! of Korean text (CP949) are read as bytes and so are not found by what is typed.
use super::{
    Ending, FileMatches, LINE_LIMIT, LineMatch, SIZE_LIMIT, SearchEvent, Stop,
    content::{ContentReport, Pattern, clip},
    local::{Found, walk},
};
use crate::storage::Result;
use grep_regex::RegexMatcher;
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
use std::{io, path::Path};

/// One file's found lines, as the searcher reports them.
struct Lines<'a> {
    lines: Vec<LineMatch>,
    binary: bool,
    stop: &'a Stop,
}

impl Sink for Lines<'_> {
    type Error = io::Error;
    fn matched(&mut self, _: &Searcher, found: &SinkMatch<'_>) -> io::Result<bool> {
        self.lines.push(LineMatch {
            line: found.line_number().unwrap_or(0),
            text: clip(found.bytes()),
        });
        // One more than the limit is enough to know the limit was passed.
        Ok(self.lines.len() <= LINE_LIMIT && !self.stop.asked())
    }
    fn binary_data(&mut self, _: &Searcher, _: u64) -> io::Result<bool> {
        self.binary = true;
        Ok(false)
    }
}

fn searcher() -> Searcher {
    SearcherBuilder::new()
        .line_number(true)
        // Looks at the whole buffer, not only at found lines, and ends the file at its first NUL.
        .binary_detection(BinaryDetection::quit(0))
        .bom_sniffing(true)
        .build()
}

/// What one walker thread makes of an entry.
fn searched(
    searcher: &mut Searcher,
    matcher: &RegexMatcher,
    entry: ignore::DirEntry,
    stop: &Stop,
) -> Option<Found<FileMatches>> {
    if !entry.file_type().is_some_and(|kind| kind.is_file()) {
        return None;
    }
    let Some(path) = entry.path().to_str() else {
        return Some(Found::Skipped);
    };
    match entry.metadata() {
        Ok(meta) if meta.len() <= SIZE_LIMIT => {}
        _ => return Some(Found::Skipped),
    }
    let mut lines = Lines {
        lines: Vec::new(),
        binary: false,
        stop,
    };
    if searcher
        .search_path(matcher, entry.path(), &mut lines)
        .is_err()
    {
        return Some(Found::Skipped);
    }
    // Lines found before the NUL of a binary file are not text anybody wants to read.
    if lines.binary || lines.lines.is_empty() {
        return None;
    }
    Some(Found::Hit(FileMatches {
        path: path.to_owned(),
        lines: lines.lines,
    }))
}

pub fn content<F: FnMut(SearchEvent)>(
    root: &Path,
    pattern: &Pattern,
    include_ignored: bool,
    stop: &Stop,
    report: &mut ContentReport<F>,
) -> Result<Ending> {
    let matcher = pattern.matcher()?;
    let look = || {
        let matcher = matcher.clone();
        let mut searcher = searcher();
        move |entry| searched(&mut searcher, &matcher, entry, stop)
    };
    walk(root, include_ignored, stop, look, report)
}

#[cfg(test)]
mod tests {
    use super::super::{BAD_REGEX, FILE_LIMIT, NO_FOLDER, Options};
    use super::*;
    use std::fs;

    struct Tree(tempfile::TempDir);

    impl Tree {
        fn new(files: &[(&str, &[u8])]) -> Self {
            let tree = Self(tempfile::tempdir().unwrap());
            for (name, body) in files {
                tree.write(name, body);
            }
            tree
        }
        fn write(&self, relative: &str, body: &[u8]) {
            let path = self.0.path().join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, body).unwrap();
        }
        fn root(&self) -> &Path {
            self.0.path()
        }
    }

    fn options(regex: bool, case_sensitive: bool, include_ignored: bool) -> Options {
        Options {
            case_sensitive,
            include_ignored,
            regex,
        }
    }

    /// Files relative to the tree, sorted, each with its line numbers and texts.
    type Found = Vec<(String, Vec<(u64, String)>)>;

    /// The files found and the summary.
    fn search(tree: &Tree, text: &str, options: Options) -> Result<(Found, SearchEvent)> {
        let pattern = Pattern::new(text, options)?;
        let mut events = Vec::new();
        let mut report = ContentReport::new(|event| events.push(event));
        let ending = content(
            tree.root(),
            &pattern,
            options.include_ignored,
            &Stop::never(),
            &mut report,
        )?;
        assert_eq!(ending, Ending::Finished);
        report.finish(!options.include_ignored);
        let done = events.pop().unwrap();
        let root = tree.root().to_str().unwrap().to_owned();
        let mut files: Found = events
            .into_iter()
            .flat_map(|event| match event {
                SearchEvent::Matches { files } => files,
                other => panic!("unexpected {other:?}"),
            })
            .map(|file| {
                let path = file.path.strip_prefix(&root).unwrap();
                let lines = file.lines.into_iter().map(|l| (l.line, l.text)).collect();
                (
                    path.trim_start_matches(['/', '\\']).replace('\\', "/"),
                    lines,
                )
            })
            .collect();
        files.sort();
        Ok((files, done))
    }

    fn one(path: &str, lines: &[(u64, &str)]) -> (String, Vec<(u64, String)>) {
        let lines = lines.iter().map(|(n, t)| (*n, t.to_string())).collect();
        (path.to_string(), lines)
    }

    #[test]
    fn finds_text_as_written_with_its_line_numbers() {
        let tree = Tree::new(&[
            ("src/a.rs", b"fn main() {\n    let x = a.b(1);\r\n}\n"),
            ("src/b.rs", b"axb(\nA.B(\n"),
            ("notes.txt", b"nothing here\n"),
        ]);
        let (files, done) = search(&tree, "a.b(", options(false, false, false)).unwrap();
        assert_eq!(
            files,
            [
                one("src/a.rs", &[(2, "    let x = a.b(1);")]),
                one("src/b.rs", &[(2, "A.B(")]),
            ]
        );
        assert!(matches!(
            done,
            SearchEvent::Done {
                count: 2,
                lines: 2,
                limited: false,
                skipped: 0,
                ..
            }
        ));
        let (exact, _) = search(&tree, "a.b(", options(false, true, false)).unwrap();
        assert_eq!(exact.len(), 1);
    }

    #[test]
    fn a_regex_is_used_only_when_asked_and_a_broken_one_is_named() {
        let tree = Tree::new(&[("a.txt", b"id: 42\nid: x\n")]);
        let (files, _) = search(&tree, r"id: \d+", options(true, false, false)).unwrap();
        assert_eq!(files, [one("a.txt", &[(1, "id: 42")])]);
        let (literal, _) = search(&tree, r"id: \d+", options(false, false, false)).unwrap();
        assert!(literal.is_empty());
        let broken = search(&tree, "id: (", options(true, false, false));
        assert_eq!(broken.err().as_deref(), Some(BAD_REGEX.text()));
    }

    #[test]
    fn ignored_and_hidden_files_are_searched_only_when_included() {
        let tree = Tree::new(&[
            ("app/main.rs", b"needle\n"),
            ("app/.env", b"needle\n"),
            (".cache/x.txt", b"needle\n"),
            ("target/out.txt", b"needle\n"),
        ]);
        fs::create_dir(tree.root().join(".git")).unwrap();
        fs::write(tree.root().join(".gitignore"), "target/\n").unwrap();
        let (files, _) = search(&tree, "needle", options(false, false, false)).unwrap();
        assert_eq!(files, [one("app/main.rs", &[(1, "needle")])]);
        let (all, _) = search(&tree, "needle", options(false, false, true)).unwrap();
        let paths: Vec<&str> = all.iter().map(|(path, _)| path.as_str()).collect();
        assert_eq!(
            paths,
            [".cache/x.txt", "app/.env", "app/main.rs", "target/out.txt"]
        );
    }

    #[test]
    fn a_binary_file_ends_at_its_first_nul() {
        let mut late = b"needle at the start\n".to_vec();
        late.extend(vec![b'x'; 200_000]);
        late.extend(b"\n\0 binary after a long text\nneedle again\n");
        let tree = Tree::new(&[
            ("image.bin", b"needle\0\x01\x02needle\n"),
            ("late.dat", &late),
            ("text.txt", b"one needle\n"),
        ]);
        let (files, _) = search(&tree, "needle", options(false, false, false)).unwrap();
        assert_eq!(files, [one("text.txt", &[(1, "one needle")])]);
    }

    #[test]
    fn utf16_with_a_bom_is_read_as_text() {
        let mut le = vec![0xFF, 0xFE];
        for unit in "첫 줄\r\n찾는 글자 needle\r\n".encode_utf16() {
            le.extend(unit.to_le_bytes());
        }
        let mut be = vec![0xFE, 0xFF];
        for unit in "needle 하나\n".encode_utf16() {
            be.extend(unit.to_be_bytes());
        }
        // Korean in CP949 is bytes the typed text does not match: a known limit.
        let (cp949, _, _) = encoding_rs::EUC_KR.encode("찾는 글자\n");
        let tree = Tree::new(&[("le.txt", &le), ("be.txt", &be), ("cp949.txt", &cp949)]);
        let (files, _) = search(&tree, "needle", options(false, false, false)).unwrap();
        assert_eq!(
            files,
            [
                one("be.txt", &[(1, "needle 하나")]),
                one("le.txt", &[(2, "찾는 글자 needle")]),
            ]
        );
        let (korean, _) = search(&tree, "찾는 글자", options(false, false, false)).unwrap();
        let paths: Vec<&str> = korean.iter().map(|(path, _)| path.as_str()).collect();
        assert_eq!(paths, ["le.txt"]);
    }

    #[test]
    fn a_file_over_the_size_limit_is_skipped_and_counted() {
        let mut big = b"needle\n".to_vec();
        big.resize(SIZE_LIMIT as usize + 1, b'x');
        let mut fits = b"needle\n".to_vec();
        fits.resize(SIZE_LIMIT as usize, b'x');
        let tree = Tree::new(&[("big.log", &big), ("fits.log", &fits)]);
        let (files, done) = search(&tree, "needle", options(false, false, false)).unwrap();
        assert_eq!(files, [one("fits.log", &[(1, "needle")])]);
        assert!(matches!(done, SearchEvent::Done { skipped: 1, .. }));
    }

    #[test]
    fn stops_at_the_file_limit_and_at_the_line_limit() {
        let tree = Tree::new(&[]);
        for index in 0..FILE_LIMIT + 20 {
            tree.write(&format!("d{}/f{index}.txt", index % 7), b"needle\n");
        }
        let (files, done) = search(&tree, "needle", options(false, false, false)).unwrap();
        assert_eq!(files.len(), FILE_LIMIT);
        assert!(matches!(
            done,
            SearchEvent::Done {
                count: FILE_LIMIT,
                limited: true,
                ..
            }
        ));
        let many = Tree::new(&[("many.txt", "needle\n".repeat(LINE_LIMIT + 50).as_bytes())]);
        let (files, done) = search(&many, "needle", options(false, false, false)).unwrap();
        assert_eq!(files[0].1.len(), LINE_LIMIT);
        assert_eq!(files[0].1.last().unwrap().0, LINE_LIMIT as u64);
        assert!(matches!(
            done,
            SearchEvent::Done {
                count: 1,
                lines: LINE_LIMIT,
                limited: true,
                ..
            }
        ));
    }

    #[test]
    fn a_long_line_is_cut_and_a_stopped_search_reports_nothing() {
        let long = format!("{}needle{}\n", "가".repeat(300), "x".repeat(10_000));
        let tree = Tree::new(&[("min.js", long.as_bytes())]);
        let (files, _) = search(&tree, "needle", options(false, false, false)).unwrap();
        assert_eq!(files[0].1[0].1.chars().count(), 240);

        let (signal, stop) = Stop::signal();
        signal.send_replace(true);
        let pattern = Pattern::new("needle", Options::default()).unwrap();
        let mut events = Vec::new();
        let mut report = ContentReport::new(|event| events.push(event));
        let ending = content(tree.root(), &pattern, false, &stop, &mut report).unwrap();
        assert_eq!(ending, Ending::Stopped);
        drop(report);
        assert!(events.is_empty());
    }

    #[test]
    fn a_missing_folder_is_refused() {
        let tree = Tree::new(&[("a.txt", b"a\n")]);
        let missing = tree.root().join("none");
        let pattern = Pattern::new("a", Options::default()).unwrap();
        let mut report = ContentReport::new(|_| {});
        let refused = content(&missing, &pattern, false, &Stop::never(), &mut report);
        assert_eq!(refused.err().as_deref(), Some(NO_FOLDER.text()));
    }
}
