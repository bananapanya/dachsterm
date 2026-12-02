//! Reading what the server's name and content searches write. Before the marker line come the
//! login shell's own messages; after it, one path per name, each ending in NUL and starting with
//! `./`. A content search first names its tool on a line of its own, then writes one record per
//! found line. stderr has the same marker, and each line after it is a folder or a file the
//! search could not read.
use super::{BAD_REGEX, NO_FOLDER, Tool};
use crate::storage::Result;
use crate::ui_text::MessageKey as Msg;

/// What a login shell's own files may print before the marker line.
const NOISE_LIMIT: usize = 64 * 1024;
/// A longer name is not a path any system allows; such output is not ours.
const NAME_LIMIT: usize = 64 * 1024;

pub const NO_SHELL: Msg = Msg::NATIVE_REMOTE_EXEC_REMOTE_COMMAND_EXECUTION_IS_NOT;
pub const NO_FIND: Msg = Msg::NATIVE_FILE_SEARCH_FIND_LACKS_NAME_OPTIONS;
pub const NO_CONTENT_TOOLS: Msg = Msg::NATIVE_FILE_SEARCH_FIND_LACKS_CONTENT_OPTIONS;
const DAMAGED: Msg = Msg::NATIVE_FILE_SEARCH_COULD_NOT_READ_RESULTS;
/// Bytes of a found line kept for the window: enough for the characters it shows.
const LINE_KEEP: usize = super::LINE_CHARS * 4 + 16;

/// The script's exit code when `cd` into the folder failed.
pub const EXIT_NO_FOLDER: u32 = 96;
/// The script's exit code when `find` lacks an option the search needs.
pub const EXIT_NO_FIND: u32 = 97;
/// The content script's exit code when the tool refused the regular expression.
pub const EXIT_BAD_PATTERN: u32 = 95;
/// The content script's exit code when `find -print0` or `xargs -0` is missing.
pub const EXIT_NO_XARGS: u32 = 98;

/// Waits for the marker line, then gives what follows.
struct AfterMarker {
    marker: Vec<u8>,
    /// `None` once the marker has come.
    before: Option<Vec<u8>>,
}

impl AfterMarker {
    fn new(marker: &str) -> Self {
        Self {
            marker: marker.as_bytes().to_vec(),
            before: Some(Vec::new()),
        }
    }
    /// What of `data` follows the marker line. Too much before it means no marker will come.
    fn feed<'a>(&mut self, data: &'a [u8]) -> Result<std::borrow::Cow<'a, [u8]>> {
        let Some(before) = &mut self.before else {
            return Ok(data.into());
        };
        before.extend_from_slice(data);
        let mut start = 0;
        while let Some(at) = before[start..].iter().position(|b| *b == b'\n') {
            let line = &before[start..start + at];
            start += at + 1;
            if line.strip_suffix(b"\r").unwrap_or(line) == self.marker {
                let rest = before.split_off(start);
                self.before = None;
                return Ok(rest.into());
            }
        }
        if before.len() > NOISE_LIMIT {
            return Err(NO_SHELL.into());
        }
        Ok(Vec::new().into())
    }
    fn started(&self) -> bool {
        self.before.is_none()
    }
}

/// The names in stdout, however the pieces happen to be cut.
pub struct Names {
    marker: AfterMarker,
    pending: Vec<u8>,
}

impl Names {
    pub fn new(marker: &str) -> Self {
        Self {
            marker: AfterMarker::new(marker),
            pending: Vec::new(),
        }
    }
    /// The names this piece completes, without the leading `./`.
    pub fn feed(&mut self, data: &[u8]) -> Result<Vec<Vec<u8>>> {
        let data = self.marker.feed(data)?;
        self.pending.extend_from_slice(&data);
        let mut names = Vec::new();
        let mut start = 0;
        while let Some(at) = self.pending[start..].iter().position(|b| *b == 0) {
            let name = &self.pending[start..start + at];
            start += at + 1;
            let name = name.strip_prefix(b"./").unwrap_or(name);
            if !name.is_empty() && name != b"." {
                names.push(name.to_vec());
            }
        }
        self.pending.drain(..start);
        if self.pending.len() > NAME_LIMIT {
            return Err(DAMAGED.into());
        }
        Ok(names)
    }
    /// Why the output ended as it did: no marker means the script never ran.
    pub fn finish(&self, exit: Option<u32>) -> Result<()> {
        if !self.marker.started() {
            return Err(NO_SHELL.into());
        }
        match exit {
            Some(EXIT_NO_FOLDER) => Err(NO_FOLDER.into()),
            Some(EXIT_NO_FIND) => Err(NO_FIND.into()),
            _ => Ok(()),
        }
    }
}

/// One found line: the file's name below the folder (without `./`), the line number and the
/// line's first bytes.
#[derive(Debug, PartialEq, Eq)]
pub struct Record {
    pub name: Vec<u8>,
    pub line: u64,
    pub text: Vec<u8>,
}

/// `12:text` after a name. Anything else is not a found line.
fn numbered(name: &[u8], body: &[u8]) -> Option<Record> {
    let colon = body.iter().position(|b| *b == b':')?;
    let digits = &body[..colon];
    if digits.is_empty() || !digits.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let name = name.strip_prefix(b"./").unwrap_or(name);
    if name.is_empty() {
        return None;
    }
    let text = &body[colon + 1..];
    Some(Record {
        name: name.to_vec(),
        line: std::str::from_utf8(digits).ok()?.parse().ok()?,
        text: text[..text.len().min(LINE_KEEP)].to_vec(),
    })
}

/// BusyBox's `name:12:text`, split at the first `:digits:`. A name holding that is read wrong.
fn colon_separated(record: &[u8]) -> Option<Record> {
    let mut from = 0;
    while let Some(at) = record[from..].iter().position(|b| *b == b':') {
        let at = from + at;
        if let Some(found) = numbered(&record[..at], &record[at + 1..]) {
            return Some(found);
        }
        from = at + 1;
    }
    None
}

/// The found lines in stdout, however the pieces happen to be cut. `rg --null` and GNU `grep -Z`
/// write `name\0` before `12:text`, so a name may hold any byte but NUL; BusyBox `grep` has no
/// such option.
pub struct Lines {
    marker: AfterMarker,
    tool: Option<Tool>,
    pending: Vec<u8>,
    /// The rest of a line too long to keep is dropped up to its line break.
    skipping: bool,
}

impl Lines {
    pub fn new(marker: &str) -> Self {
        Self {
            marker: AfterMarker::new(marker),
            tool: None,
            pending: Vec::new(),
            skipping: false,
        }
    }
    pub fn tool(&self) -> Option<Tool> {
        self.tool
    }
    /// The lines this piece completes.
    pub fn feed(&mut self, data: &[u8]) -> Result<Vec<Record>> {
        let data = self.marker.feed(data)?;
        self.pending.extend_from_slice(&data);
        let mut start = 0;
        if self.tool.is_none() {
            let Some(at) = self.pending.iter().position(|b| *b == b'\n') else {
                if self.pending.len() > NOISE_LIMIT {
                    return Err(DAMAGED.into());
                }
                return Ok(Vec::new());
            };
            self.tool = Some(match &self.pending[..at] {
                b"rg" => Tool::Rg,
                b"grep" => Tool::Grep,
                b"busybox" => Tool::Busybox,
                _ => return Err(DAMAGED.into()),
            });
            start = at + 1;
        }
        let mut found = Vec::new();
        loop {
            let rest = &self.pending[start..];
            if self.skipping {
                match rest.iter().position(|b| *b == b'\n') {
                    Some(at) => {
                        start += at + 1;
                        self.skipping = false;
                        continue;
                    }
                    None => {
                        start = self.pending.len();
                        break;
                    }
                }
            }
            let (record, used) = if self.tool == Some(Tool::Busybox) {
                match rest.iter().position(|b| *b == b'\n') {
                    Some(at) => (colon_separated(&rest[..at]), at + 1),
                    None if rest.len() > NAME_LIMIT + LINE_KEEP => {
                        self.skipping = true;
                        (colon_separated(rest), rest.len())
                    }
                    None => break,
                }
            } else {
                let Some(nul) = rest.iter().position(|b| *b == 0) else {
                    if rest.len() > NAME_LIMIT {
                        return Err(DAMAGED.into());
                    }
                    break;
                };
                let body = &rest[nul + 1..];
                match body.iter().position(|b| *b == b'\n') {
                    Some(at) => (numbered(&rest[..nul], &body[..at]), nul + at + 2),
                    None if body.len() > LINE_KEEP => {
                        self.skipping = true;
                        (numbered(&rest[..nul], body), rest.len())
                    }
                    None => break,
                }
            };
            found.extend(record);
            start += used;
        }
        self.pending.drain(..start);
        Ok(found)
    }
    /// Why the output ended as it did: no marker means the script never ran.
    pub fn finish(&self, exit: Option<u32>) -> Result<()> {
        if !self.marker.started() {
            return Err(NO_SHELL.into());
        }
        match exit {
            Some(EXIT_NO_FOLDER) => Err(NO_FOLDER.into()),
            Some(EXIT_BAD_PATTERN) => Err(BAD_REGEX.into()),
            Some(EXIT_NO_XARGS) => Err(NO_CONTENT_TOOLS.into()),
            _ => Ok(()),
        }
    }
}

/// Counts the lines of stderr after the marker: one for each folder `find` could not read.
pub struct Problems {
    marker: AfterMarker,
    open_line: bool,
    pub count: usize,
}

impl Problems {
    pub fn new(marker: &str) -> Self {
        Self {
            marker: AfterMarker::new(marker),
            open_line: false,
            count: 0,
        }
    }
    pub fn feed(&mut self, data: &[u8]) {
        // Messages before the marker are the login shell's, not the search's; past the limit
        // they stop being looked at.
        let Ok(data) = self.marker.feed(data) else {
            return;
        };
        for byte in data.iter() {
            if *byte == b'\n' {
                self.open_line = false;
            } else if !self.open_line {
                self.open_line = true;
                self.count += 1;
            }
        }
    }
}

/// A name in the session's encoding. `None` for bytes that are not text in it: such a file could
/// not be opened by that name.
pub fn decode(name: &[u8], label: &str) -> Option<String> {
    let encoding = crate::encoding::get(label).unwrap_or(encoding_rs::UTF_8);
    let (text, errors) = encoding.decode_without_bom_handling(name);
    (!errors).then(|| text.into_owned())
}

/// `relative` under the folder `root`, both server paths.
pub fn joined(root: &str, relative: &str) -> String {
    if root.ends_with('/') {
        format!("{root}{relative}")
    } else {
        format!("{root}/{relative}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MARKER: &str = "DACHSTERM-m";

    #[test]
    fn names_split_at_nul_across_pieces() {
        let mut names = Names::new(MARKER);
        let mut found = Vec::new();
        for piece in [
            &b"Welcome to the server\r\nDACHSTE"[..],
            b"RM-m\n./a/b.t",
            b"xt\0./with\nnewline\0",
            b"./c\0",
        ] {
            found.extend(names.feed(piece).unwrap());
        }
        assert_eq!(found, [&b"a/b.txt"[..], b"with\nnewline", b"c"]);
        assert!(names.finish(Some(0)).is_ok());
    }

    #[test]
    fn a_name_cut_by_the_end_is_left_out() {
        let mut names = Names::new(MARKER);
        let found = names.feed(b"DACHSTERM-m\n./whole\0./cut-of").unwrap();
        assert_eq!(found, [b"whole"]);
        // `find` was stopped mid-name; what came whole stays.
        assert!(names.finish(None).is_ok());
    }

    #[test]
    fn a_marker_inside_a_line_is_not_the_marker() {
        let mut names = Names::new(MARKER);
        assert!(
            names
                .feed(b"say DACHSTERM-m here\n./x\0")
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            names.finish(Some(0)).err().as_deref(),
            Some(NO_SHELL.text())
        );
    }

    #[test]
    fn no_marker_means_no_posix_shell() {
        let mut names = Names::new(MARKER);
        assert!(
            names
                .feed(b"'sh' is not recognized\r\n")
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            names.finish(Some(1)).err().as_deref(),
            Some(NO_SHELL.text())
        );
        let mut chatty = Names::new(MARKER);
        let noise = vec![b'x'; NOISE_LIMIT + 1];
        assert_eq!(chatty.feed(&noise).err().as_deref(), Some(NO_SHELL.text()));
    }

    #[test]
    fn the_scripts_exit_codes_say_what_was_missing() {
        let mut names = Names::new(MARKER);
        names.feed(b"DACHSTERM-m\n").unwrap();
        assert_eq!(
            names.finish(Some(96)).err().as_deref(),
            Some(NO_FOLDER.text())
        );
        assert_eq!(
            names.finish(Some(97)).err().as_deref(),
            Some(NO_FIND.text())
        );
        // `find` reports unreadable folders with 1 and still lists the rest.
        assert!(names.finish(Some(1)).is_ok());
    }

    #[test]
    fn an_endless_name_is_refused() {
        let mut names = Names::new(MARKER);
        names.feed(b"DACHSTERM-m\n").unwrap();
        let long = vec![b'a'; NAME_LIMIT + 1];
        assert_eq!(names.feed(&long).err().as_deref(), Some(DAMAGED.text()));
    }

    #[test]
    fn problems_are_the_lines_after_the_marker() {
        let mut problems = Problems::new(MARKER);
        problems.feed(b"bashrc: warning\nDACHSTERM-m\nfind: './a': Permission denied\nfind: ");
        problems.feed(b"'./b': Permission denied\n");
        assert_eq!(problems.count, 2);
    }

    #[test]
    fn names_are_read_in_the_session_encoding() {
        let (euc_kr, _, _) = encoding_rs::EUC_KR.encode("보고서.txt");
        assert_eq!(decode(&euc_kr, "euc-kr").as_deref(), Some("보고서.txt"));
        // The same bytes are no UTF-8 text, and a broken name cannot be opened.
        assert_eq!(decode(&euc_kr, "utf-8"), None);
        assert_eq!(
            decode("보고서.txt".as_bytes(), "utf-8").as_deref(),
            Some("보고서.txt")
        );
        assert_eq!(decode(b"a\xffb", "utf-8"), None);
        assert_eq!(decode(b"plain", "original").as_deref(), Some("plain"));
    }

    fn lines(pieces: &[&[u8]]) -> (Lines, Vec<Record>) {
        let mut lines = Lines::new(MARKER);
        let mut found = Vec::new();
        for piece in pieces {
            found.extend(lines.feed(piece).unwrap());
        }
        (lines, found)
    }

    fn record(name: &str, line: u64, text: &[u8]) -> Record {
        Record {
            name: name.as_bytes().to_vec(),
            line,
            text: text.to_vec(),
        }
    }

    #[test]
    fn rg_and_gnu_records_split_at_nul_across_pieces() {
        let (found_lines, found) = lines(&[
            b"motd\nDACHSTERM-m\nr",
            b"g\n./src/a.rs\x0012:fn ma",
            b"in() {\r\n./with\nnew:line\x003:x: y\n",
            // GNU `grep -r` without a folder names files without `./`.
            b"b.txt\x00",
            b"7:\n",
        ]);
        assert_eq!(found_lines.tool(), Some(Tool::Rg));
        assert_eq!(
            found,
            [
                record("src/a.rs", 12, b"fn main() {\r"),
                record("with\nnew:line", 3, b"x: y"),
                record("b.txt", 7, b""),
            ]
        );
        assert!(found_lines.finish(Some(1)).is_ok());
    }

    #[test]
    fn busybox_records_split_at_the_first_colon_number_colon() {
        let (found_lines, found) = lines(&[
            b"DACHSTERM-m\nbusybox\n./a:b.txt:4:x:5:y\n",
            b"./c.txt:10:\xed\x95\x9c\xea\xb8\x80\n",
            // A line that is no record, as from a name holding a line break.
            b"Binary file ./x matches\n./d:2",
            b"0:z\n",
        ]);
        assert_eq!(found_lines.tool(), Some(Tool::Busybox));
        assert_eq!(
            found,
            [
                record("a:b.txt", 4, b"x:5:y"),
                record("c.txt", 10, "한글".as_bytes()),
                record("d", 20, b"z"),
            ]
        );
    }

    #[test]
    fn a_long_line_is_kept_short_and_the_next_one_still_read() {
        let mut long = b"DACHSTERM-m\ngrep\n./min.js\x001:".to_vec();
        long.extend(vec![b'x'; 300_000]);
        let (_, first) = lines(&[&long]);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].text.len(), LINE_KEEP);
        let (found_lines, found) = lines(&[&long, b"xxx\n./b\x002:ok\n"]);
        assert_eq!(found.len(), 2);
        assert_eq!(found[1], record("b", 2, b"ok"));
        assert!(found_lines.finish(None).is_ok());
        // The same for BusyBox, whose records have no NUL.
        let mut busy = b"DACHSTERM-m\nbusybox\n./min.js:1:".to_vec();
        busy.extend(vec![b'x'; 300_000]);
        let (_, found) = lines(&[&busy, b"\n./b:2:ok\n"]);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].text.len(), LINE_KEEP);
    }

    #[test]
    fn the_content_scripts_exit_codes_say_what_went_wrong() {
        let (found_lines, _) = lines(&[b"DACHSTERM-m\n"]);
        assert_eq!(
            found_lines.finish(Some(96)).err().as_deref(),
            Some(NO_FOLDER.text())
        );
        let (found_lines, _) = lines(&[b"DACHSTERM-m\nrg\n"]);
        assert_eq!(
            found_lines.finish(Some(95)).err().as_deref(),
            Some(BAD_REGEX.text())
        );
        assert_eq!(
            found_lines.finish(Some(98)).err().as_deref(),
            Some(NO_CONTENT_TOOLS.text())
        );
        // `grep` says 2 for a file it could not read and still lists the rest.
        assert!(found_lines.finish(Some(2)).is_ok());
        let silent = Lines::new(MARKER);
        assert_eq!(
            silent.finish(Some(0)).err().as_deref(),
            Some(NO_SHELL.text())
        );
        let mut odd = Lines::new(MARKER);
        assert_eq!(
            odd.feed(b"DACHSTERM-m\nag\n").err().as_deref(),
            Some(DAMAGED.text())
        );
        let mut endless = Lines::new(MARKER);
        endless.feed(b"DACHSTERM-m\nrg\n").unwrap();
        let name = vec![b'a'; NAME_LIMIT + 1];
        assert_eq!(endless.feed(&name).err().as_deref(), Some(DAMAGED.text()));
    }

    #[test]
    fn a_name_joins_its_folder() {
        assert_eq!(joined("/srv/app", "a/b.txt"), "/srv/app/a/b.txt");
        assert_eq!(joined("/", "etc/hosts"), "/etc/hosts");
    }
}
