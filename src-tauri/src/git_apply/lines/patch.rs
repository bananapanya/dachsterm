//! The chosen lines of one file, picked out of Git's own diff of it (GV.1). The bytes stay as Git
//! wrote them, so line endings and encodings reach `git apply` unchanged (GV.0 measured CRLF,
//! mixed endings, CP949, EUC-KR and UTF-16 with `working-tree-encoding` that way).
//!
//! Each change is a block of removed lines followed by added ones. A block with as many of each
//! pairs them line by line, so any of its pairs can be chosen; one with a different number of each
//! is taken whole once any of its lines is chosen, since which old line an added line replaces is
//! then a guess. An unchosen change becomes context from the side the patch is applied to.

/// Lines `from..=to`, counted from 1.
pub(crate) type Range = [u32; 2];

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub(crate) enum Refusal {
    /// Git sees a binary file: there are no lines to choose.
    Binary,
    /// Not one plain file: a copy, a submodule, or more than one file in the diff.
    Unsupported,
    /// None of the chosen lines is a change.
    NoLines,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Picked {
    pub patch: Vec<u8>,
    /// The diff's right side has no file, such as a file deleted from the working tree.
    pub new_absent: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Context,
    Removed,
    Added,
}

struct Line<'a> {
    kind: Kind,
    /// Without its mark, with its line ending.
    text: &'a [u8],
    /// `\ No newline at end of file`, which belongs to this line.
    marker: Option<&'a [u8]>,
    old: u32,
    new: u32,
}

struct Hunk<'a> {
    /// Where the hunk starts on each side, as a line number even when that side is empty.
    old_at: u32,
    new_at: u32,
    lines: Vec<Line<'a>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FileKind {
    Modified,
    New,
    Deleted,
    Renamed,
}

struct Header<'a> {
    lines: Vec<&'a [u8]>,
    kind: FileKind,
    minus: &'a [u8],
    plus: &'a [u8],
}

fn split_lines(bytes: &[u8]) -> Vec<&[u8]> {
    let mut lines = Vec::new();
    let mut start = 0;
    for (at, byte) in bytes.iter().enumerate() {
        if *byte == b'\n' {
            lines.push(&bytes[start..=at]);
            start = at + 1;
        }
    }
    if start < bytes.len() {
        lines.push(&bytes[start..]);
    }
    lines
}

fn trim_end(line: &[u8]) -> &[u8] {
    line.strip_suffix(b"\n").unwrap_or(line)
}

fn read_header<'a>(lines: &[&'a [u8]]) -> Result<Header<'a>, Refusal> {
    let mut kind = FileKind::Modified;
    let (mut minus, mut plus) = (None, None);
    let mut kept = Vec::new();
    for line in lines {
        let text = trim_end(line);
        if text.starts_with(b"Binary files ") || text.starts_with(b"GIT binary patch") {
            return Err(Refusal::Binary);
        }
        if text.starts_with(b"copy from ") || text.starts_with(b"copy to ") {
            return Err(Refusal::Unsupported);
        }
        if text.ends_with(b" 160000") {
            // A submodule: its "lines" are commits.
            return Err(Refusal::Unsupported);
        }
        if text.starts_with(b"old mode ") || text.starts_with(b"new mode ") {
            // Lines only; a mode change stays where it is.
            continue;
        }
        if text.starts_with(b"new file mode ") {
            kind = FileKind::New;
        } else if text.starts_with(b"deleted file mode ") {
            kind = FileKind::Deleted;
        } else if text.starts_with(b"rename from ")
            || text.starts_with(b"similarity index ")
            || text.starts_with(b"dissimilarity index ")
        {
            kind = FileKind::Renamed;
        } else if let Some(name) = text.strip_prefix(b"--- ") {
            minus = Some(name);
        } else if let Some(name) = text.strip_prefix(b"+++ ") {
            plus = Some(name);
        }
        kept.push(*line);
    }
    match (minus, plus) {
        (Some(minus), Some(plus)) => Ok(Header {
            lines: kept,
            kind,
            minus,
            plus,
        }),
        _ => Err(Refusal::Unsupported),
    }
}

/// `-12,3` or `+12` of a hunk line: where it starts and how many lines it has.
fn range_of(part: &[u8]) -> Option<(u32, u32)> {
    let text = std::str::from_utf8(part).ok()?;
    let (start, count) = text.split_once(',').unwrap_or((text, "1"));
    Some((start.parse().ok()?, count.parse().ok()?))
}

fn hunk_start(line: &[u8]) -> Option<((u32, u32), (u32, u32))> {
    let rest = line.strip_prefix(b"@@ -")?;
    let end = rest.windows(3).position(|w| w == b" @@")?;
    let mut parts = rest[..end].split(|b| *b == b' ');
    let old = range_of(parts.next()?)?;
    let new = range_of(parts.next()?.strip_prefix(b"+")?)?;
    Some((old, new))
}

/// The first line number of a side, also for a side with no lines, where Git names the line
/// before.
fn first_line(start: u32, count: u32) -> u32 {
    if count == 0 { start + 1 } else { start }
}

fn read_hunks<'a>(lines: &[&'a [u8]]) -> Result<Vec<Hunk<'a>>, Refusal> {
    let mut hunks = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        let ((old_start, old_count), (new_start, new_count)) =
            hunk_start(lines[at]).ok_or(Refusal::Unsupported)?;
        at += 1;
        let mut hunk = Hunk {
            old_at: first_line(old_start, old_count),
            new_at: first_line(new_start, new_count),
            lines: Vec::new(),
        };
        let (mut old, mut new) = (hunk.old_at, hunk.new_at);
        let (mut old_left, mut new_left) = (old_count, new_count);
        while at < lines.len() && (old_left > 0 || new_left > 0 || lines[at].starts_with(b"\\")) {
            let line = lines[at];
            at += 1;
            if line.starts_with(b"\\") {
                let last = hunk.lines.last_mut().ok_or(Refusal::Unsupported)?;
                last.marker = Some(line);
                continue;
            }
            // `diff.suppressBlankEmpty` writes an empty context line without its space.
            let (kind, text) = match line.first() {
                Some(b' ') => (Kind::Context, &line[1..]),
                Some(b'\n') => (Kind::Context, line),
                Some(b'-') => (Kind::Removed, &line[1..]),
                Some(b'+') => (Kind::Added, &line[1..]),
                _ => return Err(Refusal::Unsupported),
            };
            let takes_old = kind != Kind::Added;
            let takes_new = kind != Kind::Removed;
            if (takes_old && old_left == 0) || (takes_new && new_left == 0) {
                return Err(Refusal::Unsupported);
            }
            hunk.lines.push(Line {
                kind,
                text,
                marker: None,
                old,
                new,
            });
            if takes_old {
                old += 1;
                old_left -= 1;
            }
            if takes_new {
                new += 1;
                new_left -= 1;
            }
        }
        if old_left > 0 || new_left > 0 {
            return Err(Refusal::Unsupported);
        }
        hunks.push(hunk);
    }
    Ok(hunks)
}

fn within(ranges: &[Range], line: u32) -> bool {
    ranges
        .iter()
        .any(|[from, to]| (*from..=*to).contains(&line))
}

/// A line of the patch being written.
struct Out<'a> {
    mark: u8,
    text: &'a [u8],
    marker: Option<&'a [u8]>,
}

/// One hunk's lines with only the chosen changes. `None` when it has no chosen change.
fn pick_hunk<'a>(
    hunk: &Hunk<'a>,
    old: &[Range],
    new: &[Range],
    reverse: bool,
    every: &mut bool,
) -> Option<Vec<Out<'a>>> {
    let chosen = |line: &Line| match line.kind {
        Kind::Removed => within(old, line.old),
        Kind::Added => within(new, line.new),
        Kind::Context => false,
    };
    let change = |line: &Line<'a>| Out {
        mark: if line.kind == Kind::Removed {
            b'-'
        } else {
            b'+'
        },
        text: line.text,
        marker: line.marker,
    };
    let context = |line: &Line<'a>| Out {
        mark: b' ',
        text: line.text,
        marker: line.marker,
    };
    let mut out = Vec::new();
    let mut changed = false;
    let lines = &hunk.lines;
    let mut at = 0;
    while at < lines.len() {
        if lines[at].kind == Kind::Context {
            out.push(context(&lines[at]));
            at += 1;
            continue;
        }
        let start = at;
        while at < lines.len() && lines[at].kind == Kind::Removed {
            at += 1;
        }
        let middle = at;
        while at < lines.len() && lines[at].kind == Kind::Added {
            at += 1;
        }
        let (removed, added) = (&lines[start..middle], &lines[middle..at]);
        // What an unchosen change leaves: the side the patch is applied to.
        let kept = |line: &Line| (line.kind == Kind::Removed) != reverse;
        if !removed.is_empty() && removed.len() == added.len() {
            for (gone, came) in removed.iter().zip(added) {
                if chosen(gone) || chosen(came) {
                    out.extend([change(gone), change(came)]);
                    changed = true;
                } else {
                    *every = false;
                    out.push(context(if reverse { came } else { gone }));
                }
            }
        } else if removed.is_empty() || added.is_empty() {
            for line in removed.iter().chain(added) {
                if chosen(line) {
                    out.push(change(line));
                    changed = true;
                } else {
                    *every = false;
                    if kept(line) {
                        out.push(context(line));
                    }
                }
            }
        } else if removed.iter().chain(added).any(chosen) {
            out.extend(removed.iter().chain(added).map(change));
            changed = true;
        } else {
            *every = false;
            out.extend(removed.iter().chain(added).filter(|l| kept(l)).map(context));
        }
    }
    changed.then_some(out)
}

/// `b/x` as `a/x`, quoted or not.
fn other_side(name: &[u8], from: u8, to: u8) -> Result<Vec<u8>, Refusal> {
    let at = usize::from(name.first() == Some(&b'"'));
    if name.get(at) != Some(&from) || name.get(at + 1) != Some(&b'/') {
        return Err(Refusal::Unsupported);
    }
    let mut swapped = name.to_vec();
    swapped[at] = to;
    Ok(swapped)
}

/// A plain change of the one path the target has, for a partial new or deleted file and for a
/// rename, whose own header would undo the rename on `-R`.
fn modification(old_name: &[u8], new_name: &[u8]) -> Vec<u8> {
    // Git ends a name that has a space with a tab on these lines, and not on `diff --git`.
    let bare = |name: &[u8]| name.strip_suffix(b"\t").unwrap_or(name).to_vec();
    let mut out = b"diff --git ".to_vec();
    out.extend(bare(old_name));
    out.push(b' ');
    out.extend(bare(new_name));
    out.extend(b"\n--- ");
    out.extend(old_name);
    out.extend(b"\n+++ ");
    out.extend(new_name);
    out.push(b'\n');
    out
}

/// The patch of the chosen lines of `diff`, which is Git's diff of exactly one file. `old` and
/// `new` are line ranges on its left and right sides. With `reverse`, the patch is for
/// `git apply -R` and so keeps the right side's unchosen changes instead of the left's.
pub(crate) fn pick(
    diff: &[u8],
    old: &[Range],
    new: &[Range],
    reverse: bool,
) -> Result<Picked, Refusal> {
    let lines = split_lines(diff);
    if lines.is_empty() {
        return Err(Refusal::NoLines);
    }
    if lines
        .iter()
        .any(|line| trim_end(line).starts_with(b"Binary files "))
    {
        return Err(Refusal::Binary);
    }
    let files = lines
        .iter()
        .filter(|line| line.starts_with(b"diff --git "))
        .count();
    if files != 1 || !lines[0].starts_with(b"diff --git ") {
        return Err(Refusal::Unsupported);
    }
    let body = lines
        .iter()
        .position(|line| line.starts_with(b"@@ "))
        .unwrap_or(lines.len());
    if body == lines.len() {
        // Only the mode or the name changed.
        return Err(Refusal::NoLines);
    }
    let head = read_header(&lines[..body])?;
    let hunks = read_hunks(&lines[body..])?;
    let mut every = true;
    let mut picked = Vec::new();
    for hunk in &hunks {
        if let Some(out) = pick_hunk(hunk, old, new, reverse, &mut every) {
            picked.push((hunk, out));
        }
    }
    if picked.is_empty() {
        return Err(Refusal::NoLines);
    }
    let target_lacks_file = matches!(
        (head.kind, reverse),
        (FileKind::New, false) | (FileKind::Deleted, true)
    );
    let mut patch = match head.kind {
        FileKind::Renamed => modification(&other_side(head.plus, b'b', b'a')?, head.plus),
        FileKind::New if !every && !target_lacks_file => {
            modification(&other_side(head.plus, b'b', b'a')?, head.plus)
        }
        FileKind::Deleted if !every && !target_lacks_file => {
            modification(head.minus, &other_side(head.minus, b'a', b'b')?)
        }
        // A part of the file no longer has the hash Git wrote for the whole.
        _ => head
            .lines
            .iter()
            .filter(|line| every || !line.starts_with(b"index "))
            .flat_map(|line| line.iter().copied())
            .collect(),
    };
    // Each kept hunk moves the ones after it by the lines it adds or removes, on the side the
    // patch is not anchored to.
    let mut shift: i64 = 0;
    for (hunk, out) in picked {
        let old_count = out.iter().filter(|line| line.mark != b'+').count() as i64;
        let new_count = out.iter().filter(|line| line.mark != b'-').count() as i64;
        let (old_at, new_at) = if reverse {
            (i64::from(hunk.new_at) - shift, i64::from(hunk.new_at))
        } else {
            (i64::from(hunk.old_at), i64::from(hunk.old_at) + shift)
        };
        shift += new_count - old_count;
        let start = |at: i64, count: i64| if count == 0 { at - 1 } else { at };
        patch.extend(
            format!(
                "@@ -{},{old_count} +{},{new_count} @@\n",
                start(old_at, old_count),
                start(new_at, new_count)
            )
            .bytes(),
        );
        for line in out {
            patch.push(line.mark);
            patch.extend(line.text);
            if let Some(marker) = line.marker {
                patch.extend(marker);
            }
        }
    }
    Ok(Picked {
        patch,
        new_absent: head.plus == b"/dev/null",
    })
}
