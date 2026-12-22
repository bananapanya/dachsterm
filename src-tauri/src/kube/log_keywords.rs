//! Keywords of a log search: spaces are AND, `!word` excludes, case is ignored. Each word only ever
//! reaches the server as one quoted argument after `--`, so it cannot become shell code or an option.
use crate::ui_text::MessageKey as Msg;
use crate::{remote_exec::quote, storage::Result};

const MAX_WORDS: usize = 16;
const MAX_WORD_BYTES: usize = 256;

#[derive(Debug, Default, PartialEq)]
pub struct Keywords {
    include: Vec<String>,
    exclude: Vec<String>,
}

/// A timestamp is made of these. Words that are only these could match the timestamp kubectl puts
/// in front of every line instead of the log text.
fn timestamp_like(word: &str) -> bool {
    word.chars()
        .all(|c| c.is_ascii_digit() || matches!(c, '-' | ':' | '.' | '+' | 't' | 'T' | 'z' | 'Z'))
}

impl Keywords {
    /// An empty query is allowed here: following a log without a filter has no keywords.
    pub fn parse(query: &str) -> Result<Self> {
        let mut keywords = Self::default();
        for word in query.split_whitespace() {
            if word.len() > MAX_WORD_BYTES || word.chars().any(char::is_control) {
                return Err(Msg::NATIVE_LOG_KEYWORDS_THE_SEARCH_TERM_IS_TOO.into());
            }
            match word.strip_prefix('!') {
                Some("") => {}
                Some(rest) => keywords.exclude.push(rest.to_string()),
                None => keywords.include.push(word.to_string()),
            }
        }
        if keywords.include.len() + keywords.exclude.len() > MAX_WORDS {
            return Err(Msg::NATIVE_LOG_KEYWORDS_THE_SEARCH_TERM_CAN_CONTAIN
                .format(&[("MAX_WORDS", &MAX_WORDS)]));
        }
        Ok(keywords)
    }

    pub fn is_empty(&self) -> bool {
        self.include.is_empty() && self.exclude.is_empty()
    }

    /// `| grep` stages to put after kubectl. With `timestamped` output a word that only looks like
    /// a time is not excluded on the server, where it could drop a line for its timestamp alone;
    /// `matches` applies it to the log text afterwards.
    pub fn stages(&self, options: &str, timestamped: bool) -> String {
        let stage =
            |flags: &str, word: &str| format!(" | grep {options}-{flags} -- {}", quote(word));
        self.include
            .iter()
            .map(|word| stage("aiF", word))
            .chain(
                self.exclude
                    .iter()
                    .filter(|word| !(timestamped && timestamp_like(word)))
                    .map(|word| stage("aivF", word)),
            )
            .collect()
    }

    /// The final say on one log line, without its timestamp. grep has seen the timestamp too.
    pub fn matches(&self, text: &str) -> bool {
        let text = text.to_lowercase();
        self.include
            .iter()
            .all(|word| text.contains(&word.to_lowercase()))
            && !self
                .exclude
                .iter()
                .any(|word| text.contains(&word.to_lowercase()))
    }
}

/// A PTY cannot run grep on Windows, so a local followed log is filtered here, a line at a time.
#[derive(Debug)]
pub struct LineFilter {
    keywords: Keywords,
    pending: Vec<u8>,
    /// The start of this line was dropped, so the rest of it goes too.
    dropping: bool,
}
/// A line longer than this is dropped rather than held forever.
const MAX_PENDING: usize = 1024 * 1024;
impl LineFilter {
    pub fn new(keywords: Keywords) -> Self {
        Self {
            keywords,
            pending: Vec::new(),
            dropping: false,
        }
    }

    /// The whole lines of `piece` that match, with their line endings as they came.
    pub fn push(&mut self, piece: &[u8]) -> Vec<u8> {
        let piece = if self.dropping {
            let Some(end) = piece.iter().position(|byte| *byte == b'\n') else {
                return Vec::new();
            };
            self.dropping = false;
            &piece[end + 1..]
        } else {
            piece
        };
        self.pending.extend_from_slice(piece);
        let Some(last) = self.pending.iter().rposition(|byte| *byte == b'\n') else {
            if self.pending.len() > MAX_PENDING {
                self.pending.clear();
                self.dropping = true;
            }
            return Vec::new();
        };
        let rest = self.pending.split_off(last + 1);
        let complete = std::mem::replace(&mut self.pending, rest);
        self.matching(&complete)
    }

    /// The last line of a log that ended without a line ending.
    pub fn finish(&mut self) -> Vec<u8> {
        let rest = std::mem::take(&mut self.pending);
        self.matching(&rest)
    }

    fn matching(&self, lines: &[u8]) -> Vec<u8> {
        lines
            .split_inclusive(|byte| *byte == b'\n')
            .filter(|line| self.keywords.matches(&String::from_utf8_lossy(line)))
            .flatten()
            .copied()
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_filter_keeps_only_whole_matching_lines() {
        let mut filter = LineFilter::new(Keywords::parse("error !debug").unwrap());
        assert_eq!(filter.push(b"Error one\r\nfine\r\nerr"), b"Error one\r\n");
        assert_eq!(filter.push(b"or two\r\nerror debug\r\n"), b"error two\r\n");
        assert_eq!(filter.push(b"no newline yet"), b"");
        assert_eq!(filter.finish(), b"");
        assert_eq!(filter.push(b"last error"), b"");
        assert_eq!(filter.finish(), b"last error");
        assert_eq!(filter.finish(), b"");
    }

    #[test]
    fn the_rest_of_a_dropped_line_is_not_a_line_of_its_own() {
        let mut filter = LineFilter::new(Keywords::parse("error").unwrap());
        assert_eq!(filter.push(&vec![b'x'; MAX_PENDING + 1]), b"");
        assert_eq!(filter.push(b" error in the same line"), b"");
        assert_eq!(filter.push(b" error\nerror next\n"), b"error next\n");
    }

    #[test]
    fn spaces_are_and_and_a_bang_excludes() {
        let keywords = Keywords::parse("Error  !debug timeout !").unwrap();
        assert_eq!(keywords.include, ["Error", "timeout"]);
        assert_eq!(keywords.exclude, ["debug"]);
        assert!(keywords.matches("ERROR: request TIMEOUT"));
        assert!(!keywords.matches("error timeout debug"));
        assert!(!keywords.matches("error only"));
    }

    #[test]
    fn a_keyword_is_one_quoted_argument_after_the_double_dash() {
        let stages = Keywords::parse("$(reboot) a'b -v")
            .unwrap()
            .stages("", false);
        assert_eq!(
            stages,
            " | grep -aiF -- '$(reboot)' | grep -aiF -- 'a'\\''b' | grep -aiF -- '-v'"
        );
    }

    #[test]
    fn an_exclusion_that_could_match_a_timestamp_stays_off_the_server() {
        let keywords = Keywords::parse("error !200 !debug").unwrap();
        let stages = keywords.stages("", true);
        assert!(stages.contains("-aivF -- 'debug'"), "{stages}");
        assert!(!stages.contains("'200'"), "{stages}");
        assert!(!keywords.matches("error 200 ok"));
        assert!(keywords.stages("", false).contains("-aivF -- '200'"));
    }

    #[test]
    fn following_passes_its_grep_option_through() {
        let stages = Keywords::parse("a")
            .unwrap()
            .stages("--line-buffered ", false);
        assert_eq!(stages, " | grep --line-buffered -aiF -- 'a'");
    }

    #[test]
    fn too_much_is_refused() {
        assert!(Keywords::parse(&"x".repeat(MAX_WORD_BYTES + 1)).is_err());
        assert!(Keywords::parse(&"a ".repeat(MAX_WORDS + 1)).is_err());
        assert!(Keywords::parse("a\u{7}b").is_err());
        assert!(Keywords::parse("   ").unwrap().is_empty());
    }
}
