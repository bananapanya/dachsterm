//! Splitting appended bytes into complete lines, and the small parsers the records need.

/// A line longer than this is dropped whole: request blobs can be many megabytes and carry nothing
/// the monitor shows.
const MAX_LINE: usize = 8 * 1024 * 1024;

/// Holds the unfinished last line between reads, so a line being written is never parsed half.
#[derive(Debug, Default)]
pub struct LineReader {
    pending: Vec<u8>,
    /// Reading started in the middle of the file: the first piece is the tail of a line.
    skip_first: bool,
    /// The current line passed `MAX_LINE`; everything up to its end is dropped.
    discarding: bool,
}

impl LineReader {
    pub fn starting_mid_file() -> Self {
        Self {
            skip_first: true,
            ..Self::default()
        }
    }

    pub fn feed(&mut self, mut bytes: &[u8], mut line: impl FnMut(&[u8])) {
        while let Some(end) = bytes.iter().position(|&b| b == b'\n') {
            let (head, rest) = bytes.split_at(end);
            bytes = &rest[1..];
            if self.skip_first || self.discarding {
                self.skip_first = false;
                self.discarding = false;
                // Not `clear`, which would keep the dropped line's capacity, up to `MAX_LINE`,
                // for as long as the session lives.
                self.pending = Vec::new();
                continue;
            }
            if self.pending.is_empty() {
                emit(head, &mut line);
            } else {
                self.pending.extend_from_slice(head);
                let whole = std::mem::take(&mut self.pending);
                emit(&whole, &mut line);
            }
        }
        if self.discarding {
            return;
        }
        if self.pending.len() + bytes.len() > MAX_LINE {
            self.pending = Vec::new();
            self.discarding = true;
        } else {
            self.pending.extend_from_slice(bytes);
        }
    }
}

fn emit(line: &[u8], f: &mut impl FnMut(&[u8])) {
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    if !line.is_empty() {
        f(line);
    }
}

/// Milliseconds since the epoch for `2026-12-03T12:34:56.789Z`. Records always write UTC.
pub fn parse_timestamp(text: &str) -> Option<i64> {
    let b = text.as_bytes();
    if b.len() < 20
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let num = |range: std::ops::Range<usize>| -> Option<i64> { text.get(range)?.parse().ok() };
    let (year, month, day) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (hour, minute, second) = (num(11..13)?, num(14..16)?, num(17..19)?);
    let mut millis = 0;
    let mut rest = &text[19..];
    if let Some(frac) = rest.strip_prefix('.') {
        let digits: String = frac.chars().take_while(char::is_ascii_digit).collect();
        rest = &frac[digits.len()..];
        let padded = format!("{digits:0<3}");
        millis = padded.get(0..3)?.parse().ok()?;
    }
    if rest != "Z" || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let days = days_from_civil(year, month, day);
    Some(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + millis)
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let yoe = year - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    fn collect(reader: &mut LineReader, chunks: &[&[u8]]) -> Vec<String> {
        let mut out = Vec::new();
        for chunk in chunks {
            reader.feed(chunk, |line| {
                out.push(String::from_utf8_lossy(line).into_owned())
            });
        }
        out
    }

    #[test]
    fn keeps_a_line_split_across_reads() {
        let mut reader = LineReader::default();
        assert_eq!(
            collect(&mut reader, &[b"{\"a\":1}\n{\"b\"", b":2}\r\n{\"c\""]),
            ["{\"a\":1}", "{\"b\":2}"]
        );
        assert_eq!(collect(&mut reader, &[b":3}\n"]), ["{\"c\":3}"]);
    }

    #[test]
    fn drops_the_partial_first_line_when_starting_mid_file() {
        let mut reader = LineReader::starting_mid_file();
        assert_eq!(
            collect(&mut reader, &[b"tail of x}\n{\"a\":1}\n"]),
            ["{\"a\":1}"]
        );
    }

    #[test]
    fn drops_lines_past_the_limit() {
        let mut reader = LineReader::default();
        let big = vec![b'x'; MAX_LINE + 1];
        assert!(collect(&mut reader, &[&big]).is_empty());
        assert_eq!(collect(&mut reader, &[b"still x\nok\n"]), ["ok"]);
    }

    #[test]
    fn frees_a_dropped_line() {
        let mut reader = LineReader::default();
        let half = vec![b'x'; MAX_LINE / 2 + 1];
        assert!(collect(&mut reader, &[&half]).is_empty());
        assert!(reader.pending.capacity() > MAX_LINE / 2);
        assert!(collect(&mut reader, &[&half]).is_empty());
        assert_eq!(reader.pending.capacity(), 0);

        let mut reader = LineReader::starting_mid_file();
        assert!(collect(&mut reader, &[&half, b"\n"]).is_empty());
        assert_eq!(reader.pending.capacity(), 0);
    }

    #[test]
    fn parses_record_timestamps() {
        assert_eq!(parse_timestamp("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(
            parse_timestamp("2026-12-03T12:34:56.789Z"),
            Some(1_796_301_296_789)
        );
        assert_eq!(
            parse_timestamp("2026-12-03T12:34:56Z"),
            Some(1_796_301_296_000)
        );
        assert_eq!(parse_timestamp("2026-12-03 12:34:56"), None);
    }
}
