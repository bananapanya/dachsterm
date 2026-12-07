//! Finding text inside files (FX.5): what is searched for, how found lines go to the window and
//! where the search runs. This computer reads the files itself (`content_local.rs`); a server and a
//! WSL distribution run what they have, `rg` or `grep` (`content_remote.rs`).
use super::{
    BAD_REGEX, BATCH, BATCH_WAIT, Ending, FTP, FileMatches, LineMatch, MAX_QUERY, NO_WORDS,
    Options, SearchEvent, Stop, Tool, content_local, content_remote, local::Collect,
};
use crate::ui_text::MessageKey as Msg;
use crate::{AppState, local_files, source::Source, ssh::Connections, storage::Result};
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use std::time::Instant;

/// Files one content search reports. Past this it stops and says so.
pub const FILE_LIMIT: usize = 500;
/// Lines one content search reports, over all its files.
pub const LINE_LIMIT: usize = 5_000;
/// Characters of a found line that go to the window.
pub const LINE_CHARS: usize = 240;
/// A larger file is not searched.
pub const SIZE_LIMIT: u64 = 16 * 1024 * 1024;

const LONG_TEXT: Msg = Msg::NATIVE_FILE_SEARCH_TEXT_TOO_LONG;
const LINE_BREAK: Msg = Msg::NATIVE_FILE_SEARCH_TEXT_HAS_LINE_BREAK;

/// What a content search looks for: the text as written or, by choice, a regular expression.
#[derive(Debug, Clone)]
pub struct Pattern {
    text: String,
    regex: bool,
    case_sensitive: bool,
}

impl Pattern {
    pub fn new(text: &str, options: Options) -> Result<Self> {
        if text.len() > MAX_QUERY {
            return Err(LONG_TEXT.into());
        }
        if text.trim().is_empty() {
            return Err(NO_WORDS.into());
        }
        // A line break would make `grep` look for each line on its own; a NUL cannot be an argument.
        if text.contains(['\n', '\r', '\0']) {
            return Err(LINE_BREAK.into());
        }
        Ok(Self {
            text: text.to_owned(),
            regex: options.regex,
            case_sensitive: options.case_sensitive,
        })
    }
    pub fn text(&self) -> &str {
        &self.text
    }
    pub fn regex(&self) -> bool {
        self.regex
    }
    pub fn case_sensitive(&self) -> bool {
        self.case_sensitive
    }
    /// The matcher this computer searches with. It never matches across a line break.
    pub fn matcher(&self) -> Result<RegexMatcher> {
        RegexMatcherBuilder::new()
            .fixed_strings(!self.regex)
            .case_insensitive(!self.case_sensitive)
            .line_terminator(Some(b'\n'))
            .build(&self.text)
            .map_err(|_| BAD_REGEX.into())
    }
}

/// A found line as the window shows it: without its line break, read as UTF-8 with broken bytes
/// replaced, and cut at `LINE_CHARS` characters. A minified file's line can be megabytes long, so
/// only the bytes that can hold those characters are read.
pub fn clip(bytes: &[u8]) -> String {
    let bytes = bytes.strip_suffix(b"\n").unwrap_or(bytes);
    let bytes = bytes.strip_suffix(b"\r").unwrap_or(bytes);
    let head = &bytes[..bytes.len().min(LINE_CHARS * 4)];
    let text = String::from_utf8_lossy(head);
    match text.char_indices().nth(LINE_CHARS) {
        Some((at, _)) => text[..at].to_owned(),
        None => text.into_owned(),
    }
}

/// Found files on their way to the window: batched, counted and cut at the limits.
pub struct ContentReport<F: FnMut(SearchEvent)> {
    send: F,
    batch: Vec<FileMatches>,
    batched: usize,
    files: usize,
    lines: usize,
    limited: bool,
    skipped: usize,
    tool: Option<Tool>,
    since: Instant,
}

impl<F: FnMut(SearchEvent)> ContentReport<F> {
    pub fn new(send: F) -> Self {
        Self {
            send,
            batch: Vec::new(),
            batched: 0,
            files: 0,
            lines: 0,
            limited: false,
            skipped: 0,
            tool: None,
            since: Instant::now(),
        }
    }
    /// Adds a file's lines, as many as the line limit leaves room for. False once a limit is
    /// reached and nothing more is wanted.
    pub fn add(&mut self, path: String, mut lines: Vec<LineMatch>) -> bool {
        if self.files >= FILE_LIMIT || self.lines >= LINE_LIMIT {
            self.limited = true;
            return false;
        }
        if lines.len() > self.room() {
            lines.truncate(self.room());
            self.limited = true;
        }
        self.files += 1;
        self.lines += lines.len();
        self.batched += lines.len();
        self.batch.push(FileMatches { path, lines });
        if self.batched >= BATCH {
            self.flush();
        }
        !self.limited
    }
    /// How many more lines fit under the limit.
    pub fn room(&self) -> usize {
        LINE_LIMIT - self.lines
    }
    pub fn skip(&mut self, count: usize) {
        self.skipped += count;
    }
    /// Tells the window what a server searches with, so it can say what that leaves out.
    pub fn tool(&mut self, tool: Tool) {
        self.tool = Some(tool);
        (self.send)(SearchEvent::Tool { tool });
    }
    pub fn used(&self) -> Option<Tool> {
        self.tool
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
            self.batched = 0;
            let files = std::mem::take(&mut self.batch);
            (self.send)(SearchEvent::Matches { files });
        }
    }
    #[cfg(test)]
    pub fn full(&self) -> bool {
        self.limited
    }
    /// Sends the last files and then the summary.
    pub fn finish(mut self, gitignore: bool) {
        self.flush();
        let done = SearchEvent::Done {
            count: self.files,
            lines: self.lines,
            limited: self.limited,
            skipped: self.skipped,
            gitignore,
        };
        (self.send)(done);
    }
}

impl<F: FnMut(SearchEvent)> Collect<FileMatches> for ContentReport<F> {
    fn take(&mut self, found: FileMatches) -> bool {
        self.add(found.path, found.lines)
    }
    fn skip(&mut self) {
        ContentReport::skip(self, 1);
    }
    fn tick(&mut self) {
        ContentReport::tick(self);
    }
}

/// Searches the files under a server's folder. `encoding` is the session's, which its names use.
pub async fn remote_content<F: FnMut(SearchEvent) + Send>(
    connections: &Connections,
    id: &str,
    root: &str,
    pattern: &Pattern,
    options: Options,
    stop: Stop,
    report: &mut ContentReport<F>,
) -> Result<Ending> {
    crate::sftp::path(root)?;
    let handle = connections.handle(id)?;
    let encoding = connections.control(id)?.profile.encoding.clone();
    let place = content_remote::Place {
        root,
        pattern,
        include_ignored: options.include_ignored,
    };
    content_remote::ssh(&handle, &place, &encoding, stop, report).await
}

/// Runs one content search. What it finds and its summary go out through `send`; a failure comes
/// back.
pub(super) async fn search<F: FnMut(SearchEvent) + Send + 'static>(
    state: &AppState,
    source: &Source,
    root: String,
    text: &str,
    options: Options,
    stop: Stop,
    send: F,
) -> Result<()> {
    let pattern = Pattern::new(text, options)?;
    let mut report = ContentReport::new(send);
    let include = options.include_ignored;
    // This computer applies `.gitignore` itself; elsewhere only `rg` does.
    let mut walked = false;
    let ending = match source {
        Source::Ftp { .. } => return Err(FTP.into()),
        Source::Ssh { connection_id } => {
            remote_content(
                &state.connections,
                connection_id,
                &root,
                &pattern,
                options,
                stop,
                &mut report,
            )
            .await?
        }
        Source::Local { target_id } => {
            let target = state.locals.target(target_id)?;
            if target.kind == "wsl" {
                // Run inside the distribution, as on a server: reading its share is slow.
                crate::sftp::path(&root)?;
                let place = content_remote::Place {
                    root: &root,
                    pattern: &pattern,
                    include_ignored: include,
                };
                content_remote::wsl(&target, &place, stop, &mut report).await?
            } else {
                let native = local_files::native_path(&target, &root)?;
                // The search blocks, so the report goes to its thread and comes back.
                let (ending, back) = local_files::blocking(move || {
                    let mut report = report;
                    let ending =
                        content_local::content(&native, &pattern, include, &stop, &mut report)?;
                    Ok((ending, report))
                })
                .await?;
                report = back;
                walked = true;
                ending
            }
        }
    };
    if ending == Ending::Finished {
        let gitignore = !include && (walked || report.used() == Some(Tool::Rg));
        report.finish(gitignore);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options(regex: bool, case_sensitive: bool) -> Options {
        Options {
            case_sensitive,
            include_ignored: false,
            regex,
        }
    }

    fn finds(pattern: &Pattern, text: &str) -> bool {
        let mut found = false;
        let sink = grep_searcher::sinks::Lossy(|_, _| {
            found = true;
            Ok(false)
        });
        grep_searcher::Searcher::new()
            .search_slice(pattern.matcher().unwrap(), text.as_bytes(), sink)
            .unwrap();
        found
    }

    #[test]
    fn a_pattern_needs_text_on_one_line() {
        let plain = options(false, false);
        assert_eq!(
            Pattern::new("  ", plain).err().as_deref(),
            Some(NO_WORDS.text())
        );
        assert_eq!(
            Pattern::new("a\nb", plain).err().as_deref(),
            Some(LINE_BREAK.text())
        );
        assert!(Pattern::new(&"a".repeat(MAX_QUERY + 1), plain).is_err());
        // Spaces around the text are part of it.
        assert_eq!(Pattern::new(" fn ", plain).unwrap().text(), " fn ");
    }

    #[test]
    fn text_is_literal_unless_a_regex_is_asked_for() {
        let literal = Pattern::new("a.b(", options(false, false)).unwrap();
        assert!(finds(&literal, "x a.b( y"));
        assert!(!finds(&literal, "axb("));
        let regex = Pattern::new(r"fn \w+\(", options(true, true)).unwrap();
        assert!(finds(&regex, "pub fn main() {"));
        assert!(!finds(&regex, "FN main("));
        let broken = Pattern::new("a(", options(true, false)).unwrap();
        assert_eq!(broken.matcher().err().as_deref(), Some(BAD_REGEX.text()));
    }

    #[test]
    fn case_counts_only_when_asked() {
        let any = Pattern::new("Needle", options(false, false)).unwrap();
        assert!(finds(&any, "a NEEDLE"));
        let exact = Pattern::new("Needle", options(false, true)).unwrap();
        assert!(!finds(&exact, "a NEEDLE"));
        // Case folds beyond ASCII too.
        let greek = Pattern::new("ΣΑΣ", options(false, false)).unwrap();
        assert!(finds(&greek, "σας"));
    }

    #[test]
    fn a_line_is_cut_at_a_character_boundary() {
        assert_eq!(clip(b"plain\r\n"), "plain");
        let long = "가".repeat(LINE_CHARS + 10);
        let cut = clip(long.as_bytes());
        assert_eq!(cut.chars().count(), LINE_CHARS);
        assert!(cut.chars().all(|c| c == '가'));
        // Broken bytes become the replacement character, the rest stays.
        assert_eq!(clip(b"a\xffb"), "a\u{fffd}b");
        let huge = vec![b'x'; 5 * 1024 * 1024];
        assert_eq!(clip(&huge).len(), LINE_CHARS);
    }

    fn line(n: u64) -> LineMatch {
        LineMatch {
            line: n,
            text: format!("line {n}"),
        }
    }

    #[test]
    fn a_report_stops_at_the_line_limit_inside_a_file() {
        let mut events = Vec::new();
        let mut report = ContentReport::new(|event| events.push(event));
        assert!(report.add("/a".into(), (1..=4_990).map(line).collect()));
        // The next file has more lines than fit: it is cut and the search ends.
        assert!(!report.add("/b".into(), (1..=20).map(line).collect()));
        assert!(report.full());
        assert!(!report.add("/c".into(), vec![line(1)]));
        report.finish(true);
        let sent: Vec<(String, usize)> = events
            .iter()
            .filter_map(|event| match event {
                SearchEvent::Matches { files } => Some(files),
                _ => None,
            })
            .flatten()
            .map(|file| (file.path.clone(), file.lines.len()))
            .collect();
        assert_eq!(sent, [("/a".to_string(), 4_990), ("/b".to_string(), 10)]);
        assert_eq!(
            events.last(),
            Some(&SearchEvent::Done {
                count: 2,
                lines: LINE_LIMIT,
                limited: true,
                skipped: 0,
                gitignore: true,
            })
        );
    }

    #[test]
    fn a_report_stops_at_the_file_limit_and_batches_files() {
        let mut events = Vec::new();
        let mut report = ContentReport::new(|event| events.push(event));
        for index in 0..FILE_LIMIT {
            assert!(report.add(format!("/f{index}"), vec![line(1)]));
        }
        assert!(!report.full());
        assert!(!report.add("/one-more".into(), vec![line(1)]));
        report.skip(3);
        report.finish(false);
        let batches: Vec<usize> = events
            .iter()
            .filter_map(|event| match event {
                SearchEvent::Matches { files } => Some(files.len()),
                _ => None,
            })
            .collect();
        assert_eq!(batches, [BATCH, FILE_LIMIT - BATCH]);
        assert!(matches!(
            events.last(),
            Some(SearchEvent::Done {
                count: FILE_LIMIT,
                lines: FILE_LIMIT,
                limited: true,
                skipped: 3,
                gitignore: false,
            })
        ));
    }

    #[test]
    fn the_tool_goes_to_the_window_at_once() {
        let mut events = Vec::new();
        let mut report = ContentReport::new(|event| events.push(event));
        report.tool(Tool::Busybox);
        assert_eq!(report.used(), Some(Tool::Busybox));
        drop(report);
        let value = serde_json::to_value(&events[0]).unwrap();
        assert_eq!(value["kind"], "tool");
        assert_eq!(value["tool"], "busybox");
    }
}
