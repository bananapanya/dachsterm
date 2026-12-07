//! Finding files under a folder the user chose: on this computer, in a WSL distribution or on a
//! server. A search belongs to the tab that started it (`id`). Starting another, the cancel command,
//! closing the tab, a closed connection and the app quitting each end it. Names come to the tab in
//! batches, each with a rank the window sorts by; a content search sends files with their lines.
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState, local_files, source::Source, ssh::Connections, stops::Stops, storage::Result,
};
use icu_normalizer::ComposingNormalizerBorrowed;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};
use tauri::{State, ipc::Channel};

mod content;
mod content_local;
mod content_remote;
mod local;
mod parse;
mod remote;

pub use content::{
    ContentReport, FILE_LIMIT, LINE_CHARS, LINE_LIMIT, Pattern, SIZE_LIMIT, remote_content,
};

pub use crate::stops::Stop;

/// How many names one search reports. Past this it stops and says so.
pub const NAME_LIMIT: usize = 5_000;
/// Names per event, so that a large result does not cross one name at a time.
const BATCH: usize = 256;
/// How long found names may wait for more before they go.
const BATCH_WAIT: Duration = Duration::from_millis(100);
pub(crate) const MAX_QUERY: usize = 1_000;
const MAX_WORDS: usize = 16;

pub const FTP: Msg = Msg::NATIVE_FILE_SEARCH_NOT_OVER_FTP;
pub const NO_WORDS: Msg = Msg::NATIVE_FILE_SEARCH_ENTER_WORDS_TO_FIND;
pub const NO_FOLDER: Msg = Msg::NATIVE_FILE_SEARCH_CANNOT_OPEN_FOLDER;
pub const BAD_REGEX: Msg = Msg::NATIVE_FILE_SEARCH_INVALID_REGEX;
const LONG_QUERY: Msg = Msg::NATIVE_FILE_SEARCH_WORDS_TOO_LONG;
const BAD_REQUEST: Msg = Msg::NATIVE_FILE_SEARCH_CHECK_THE_SEARCH_REQUEST;

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Name,
    /// Searching inside files for text.
    Content,
}

/// The search's options. Only the content search reads `regex`.
#[derive(Deserialize, Debug, Default, Clone, Copy)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub case_sensitive: bool,
    /// Hidden files and what `.gitignore` leaves out, which are skipped by default.
    pub include_ignored: bool,
    /// The content search's text as a regular expression rather than as it is written.
    pub regex: bool,
}

/// One file found by name. `path` is in the form the tab's file view uses.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    pub path: String,
    /// How many of the words are only in the folders, not in the file's own name. Lower is better.
    pub rank: u8,
}

/// One line of a file, found by its content. `text` is cut at `LINE_CHARS` characters.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct LineMatch {
    pub line: u64,
    pub text: String,
}

/// The lines one file holds the text on, in the form of path the tab's file view uses.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct FileMatches {
    pub path: String,
    pub lines: Vec<LineMatch>,
}

/// What a server's or a WSL distribution's content search runs: `rg` applies `.gitignore`, the
/// others leave out only hidden names, and BusyBox's `grep` reads binary files as text.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Tool {
    Rg,
    Grep,
    Busybox,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SearchEvent {
    Names {
        hits: Vec<Hit>,
    },
    /// Files a content search found, a few at a time.
    Matches {
        files: Vec<FileMatches>,
    },
    /// The tool a server's content search runs, before what it finds.
    Tool {
        tool: Tool,
    },
    Done {
        /// Names, or files for a content search.
        count: usize,
        /// The lines a content search found.
        lines: usize,
        /// The search stopped at its limit.
        limited: bool,
        /// Folders and files that could not be read, names that could not be read as text and,
        /// in a content search of this computer, files over `SIZE_LIMIT`.
        skipped: usize,
        /// Whether `.gitignore` left files out. A server's `find` knows nothing of it.
        gitignore: bool,
    },
    Failed {
        message: String,
    },
}

/// The words of a search. A path matches when it holds every word; case and the two Unicode forms
/// of a Korean name (macOS writes NFD) do not count unless the user asks for case.
#[derive(Debug, Clone)]
pub struct Query {
    words: Vec<String>,
    case_sensitive: bool,
}

impl Query {
    pub fn new(text: &str, case_sensitive: bool) -> Result<Self> {
        if text.len() > MAX_QUERY {
            return Err(LONG_QUERY.into());
        }
        let mut query = Self {
            words: Vec::new(),
            case_sensitive,
        };
        query.words = text
            .split_whitespace()
            .map(|word| query.fold(word))
            .collect();
        query.words.dedup();
        match query.words.len() {
            0 => Err(NO_WORDS.into()),
            n if n > MAX_WORDS => Err(LONG_QUERY.into()),
            _ => Ok(query),
        }
    }
    pub fn words(&self) -> &[String] {
        &self.words
    }
    pub fn case_sensitive(&self) -> bool {
        self.case_sensitive
    }
    fn fold(&self, text: &str) -> String {
        let composed = ComposingNormalizerBorrowed::new_nfc().normalize(text);
        if self.case_sensitive {
            composed.into_owned()
        } else {
            composed.to_lowercase()
        }
    }
    /// `None` when a word is missing from the path below the searched folder (with `/` between its
    /// parts). Otherwise the number of words that are only in the folders' names.
    pub fn rank(&self, relative: &str) -> Option<u8> {
        let path = self.fold(relative);
        let name = path.rsplit('/').next().unwrap_or(&path);
        let mut outside = 0u8;
        for word in &self.words {
            if !path.contains(word.as_str()) {
                return None;
            }
            if !name.contains(word.as_str()) {
                outside += 1;
            }
        }
        Some(outside)
    }
}

/// Hits on their way to the window: batched, counted and cut at the limit.
pub struct Report<F: FnMut(SearchEvent)> {
    send: F,
    batch: Vec<Hit>,
    count: usize,
    limit: usize,
    limited: bool,
    skipped: usize,
    since: Instant,
}

impl<F: FnMut(SearchEvent)> Report<F> {
    pub fn new(limit: usize, send: F) -> Self {
        Self {
            send,
            batch: Vec::new(),
            count: 0,
            limit,
            limited: false,
            skipped: 0,
            since: Instant::now(),
        }
    }
    /// False once the limit is reached and nothing more is wanted.
    pub fn add(&mut self, hit: Hit) -> bool {
        if self.count >= self.limit {
            self.limited = true;
            return false;
        }
        self.count += 1;
        self.batch.push(hit);
        if self.batch.len() >= BATCH {
            self.flush();
        }
        true
    }
    pub fn skip(&mut self, count: usize) {
        self.skipped += count;
    }
    /// Sends what has waited long enough.
    pub fn tick(&mut self) {
        if self.since.elapsed() >= BATCH_WAIT {
            self.flush();
        }
    }
    fn flush(&mut self) {
        self.since = Instant::now();
        if !self.batch.is_empty() {
            let hits = std::mem::take(&mut self.batch);
            (self.send)(SearchEvent::Names { hits });
        }
    }
    #[cfg(test)]
    pub fn full(&self) -> bool {
        self.limited
    }
    /// Sends the last names and then the summary.
    pub fn finish(mut self, gitignore: bool) {
        self.flush();
        let done = SearchEvent::Done {
            count: self.count,
            lines: 0,
            limited: self.limited,
            skipped: self.skipped,
            gitignore,
        };
        (self.send)(done);
    }
}

/// How a search ended when it did not fail.
#[derive(Debug, PartialEq, Eq)]
pub enum Ending {
    /// Every name was looked at, or the limit was reached.
    Finished,
    /// The user stopped it. Nothing more goes to the window.
    Stopped,
}

/// Searches the names under a server's folder. `encoding` is the session's, which its names use.
pub async fn remote_names<F: FnMut(SearchEvent) + Send>(
    connections: &Connections,
    id: &str,
    root: &str,
    query: &Query,
    options: Options,
    stop: Stop,
    report: &mut Report<F>,
) -> Result<Ending> {
    crate::sftp::path(root)?;
    let handle = connections.handle(id)?;
    let encoding = connections.control(id)?.profile.encoding.clone();
    let place = remote::Place {
        root,
        query,
        include_ignored: options.include_ignored,
    };
    remote::ssh(&handle, &place, &encoding, stop, report).await
}

/// Runs one search. Its names and its summary go out through `send`; a failure comes back.
#[allow(clippy::too_many_arguments)]
async fn search<F: FnMut(SearchEvent) + Send + 'static>(
    state: &AppState,
    source: &Source,
    root: String,
    text: &str,
    mode: Mode,
    options: Options,
    stop: Stop,
    send: F,
) -> Result<()> {
    if mode == Mode::Content {
        return content::search(state, source, root, text, options, stop, send).await;
    }
    let query = Query::new(text, options.case_sensitive)?;
    let report = Report::new(NAME_LIMIT, send);
    let include = options.include_ignored;
    let (ending, report, gitignore) = match source {
        Source::Ftp { .. } => return Err(FTP.into()),
        Source::Ssh { connection_id } => {
            let mut report = report;
            let ending = remote_names(
                &state.connections,
                connection_id,
                &root,
                &query,
                options,
                stop,
                &mut report,
            )
            .await?;
            (ending, report, false)
        }
        Source::Local { target_id } => {
            let target = state.locals.target(target_id)?;
            if target.kind == "wsl" {
                // Run inside the distribution, as on a server: walking its share is slow.
                crate::sftp::path(&root)?;
                let place = remote::Place {
                    root: &root,
                    query: &query,
                    include_ignored: include,
                };
                let mut report = report;
                let ending = remote::wsl(&target, &place, stop, &mut report).await?;
                (ending, report, false)
            } else {
                let native = local_files::native_path(&target, &root)?;
                // The walk blocks, so the report goes to its thread and comes back.
                let (ending, report) = local_files::blocking(move || {
                    let mut report = report;
                    let ending = local::names(&native, &query, include, &stop, &mut report)?;
                    Ok((ending, report))
                })
                .await?;
                (ending, report, !include)
            }
        }
    };
    if ending == Ending::Finished {
        report.finish(gitignore);
    }
    Ok(())
}

/// Starts a search for the tab `id`, which stops the tab's previous one. What it finds and how it
/// ends come on `on_event`; the command itself returns when the search is over.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn file_search_start(
    state: State<'_, AppState>,
    searches: State<'_, Searches>,
    id: String,
    source: Source,
    root: String,
    query: String,
    mode: Mode,
    options: Option<Options>,
    on_event: Channel<SearchEvent>,
) -> Result<()> {
    if id.is_empty() || id.len() > 64 {
        return Err(BAD_REQUEST.into());
    }
    let (stop, _running) = searches.0.begin(id);
    let watching = stop.clone();
    let send = move |event: SearchEvent| {
        // A closed tab no longer listens; its search has been stopped for it.
        let _ = on_event.send(event);
    };
    let options = options.unwrap_or_default();
    let outcome = search(
        state.inner(),
        &source,
        root,
        &query,
        mode,
        options,
        stop,
        send.clone(),
    )
    .await;
    // A stopped search may fail on its way out, as when its channel closes; nobody listens.
    if let Err(message) = outcome
        && !watching.asked()
    {
        send(SearchEvent::Failed { message });
    }
    Ok(())
}

/// Stops the search a tab started. One that has already ended is left alone.
#[tauri::command]
pub fn file_search_cancel(searches: State<'_, Searches>, id: String) {
    searches.0.cancel(&id);
}

/// Searches in progress, by tab.
#[derive(Default)]
pub struct Searches(Stops);

impl Searches {
    /// Ends every search, as the app quits.
    pub fn cancel_all(&self) {
        self.0.cancel_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NFD: &str = "\u{1112}\u{1161}\u{11ab}\u{1100}\u{1173}\u{11af}";

    #[test]
    fn a_path_matches_when_it_holds_every_word() {
        let query = Query::new("launch  TS", false).unwrap();
        assert_eq!(query.words(), ["launch", "ts"]);
        assert_eq!(query.rank("src/terminal/launch.ts"), Some(0));
        assert_eq!(query.rank("src/launch/index.ts"), Some(1));
        assert_eq!(query.rank("src/launch/index.rs"), None);
        assert_eq!(query.rank("Launch.TS"), Some(0));
    }

    #[test]
    fn a_word_in_the_file_name_ranks_above_one_only_in_its_folders() {
        let query = Query::new("report 2026 xlsx", false).unwrap();
        let mut found: Vec<(u8, &str)> = [
            "report/2026/summary.xlsx",
            "archive/report-2026.xlsx",
            "report/2026-final.xlsx",
        ]
        .into_iter()
        .map(|path| (query.rank(path).unwrap(), path))
        .collect();
        found.sort();
        assert_eq!(
            found,
            [
                (0, "archive/report-2026.xlsx"),
                (1, "report/2026-final.xlsx"),
                (2, "report/2026/summary.xlsx"),
            ]
        );
    }

    #[test]
    fn korean_names_match_in_either_unicode_form() {
        // A name macOS wrote decomposed, searched for with what a keyboard types.
        let typed = Query::new("한글", false).unwrap();
        assert_eq!(typed.rank(&format!("docs/{NFD}.txt")), Some(0));
        let pasted = Query::new(NFD, false).unwrap();
        assert_eq!(pasted.rank("docs/한글.txt"), Some(0));
    }

    #[test]
    fn case_counts_only_when_asked() {
        let query = Query::new("Readme", true).unwrap();
        assert_eq!(query.rank("README.md"), None);
        assert_eq!(query.rank("Readme.md"), Some(0));
        assert!(query.case_sensitive());
    }

    #[test]
    fn a_search_needs_words_and_not_too_many() {
        assert_eq!(
            Query::new("   ", false).err().as_deref(),
            Some(NO_WORDS.text())
        );
        let many = vec!["w"; MAX_WORDS + 1]
            .iter()
            .enumerate()
            .map(|(i, w)| format!("{w}{i}"))
            .collect::<Vec<_>>()
            .join(" ");
        assert_eq!(
            Query::new(&many, false).err().as_deref(),
            Some(LONG_QUERY.text())
        );
        assert!(Query::new(&"a".repeat(MAX_QUERY + 1), false).is_err());
        assert_eq!(Query::new("a a A", false).unwrap().words(), ["a"]);
    }

    #[test]
    fn a_report_batches_names_and_stops_at_its_limit() {
        let mut events = Vec::new();
        let mut report = Report::new(300, |event| events.push(event));
        for index in 0..301 {
            let added = report.add(Hit {
                path: format!("/f{index}"),
                rank: 0,
            });
            assert_eq!(added, index < 300);
        }
        assert!(report.full());
        report.skip(2);
        report.finish(true);
        let sizes: Vec<usize> = events
            .iter()
            .filter_map(|event| match event {
                SearchEvent::Names { hits } => Some(hits.len()),
                _ => None,
            })
            .collect();
        assert_eq!(sizes, [BATCH, 300 - BATCH]);
        assert_eq!(
            events.last(),
            Some(&SearchEvent::Done {
                count: 300,
                lines: 0,
                limited: true,
                skipped: 2,
                gitignore: true,
            })
        );
    }

    #[test]
    fn the_window_gets_tagged_events() {
        let names = SearchEvent::Names {
            hits: vec![Hit {
                path: "/a".into(),
                rank: 1,
            }],
        };
        let value = serde_json::to_value(&names).unwrap();
        assert_eq!(value["kind"], "names");
        assert_eq!(value["hits"][0]["rank"], 1);
        let done = SearchEvent::Done {
            count: 1,
            lines: 0,
            limited: false,
            skipped: 0,
            gitignore: false,
        };
        assert_eq!(serde_json::to_value(&done).unwrap()["kind"], "done");
        let options: Options =
            serde_json::from_str(r#"{"caseSensitive":true,"includeIgnored":true,"regex":false}"#)
                .unwrap();
        assert!(options.case_sensitive && options.include_ignored && !options.regex);
        let mode: Mode = serde_json::from_str(r#""content""#).unwrap();
        assert_eq!(mode, Mode::Content);
    }
}
