//! The recent output of a terminal, replayed when its tab moves to a window of its own.
use std::collections::VecDeque;

const KEEP: usize = 2 * 1024 * 1024;
/// Short frames are joined up to this size. A shell echoes a key at a time, and an entry of its own
/// for each byte would cost many times the byte.
const CHUNK: usize = 32768;

struct Chunk {
    /// The last frame the chunk holds.
    seq: u64,
    bytes: Vec<u8>,
}
#[derive(Default)]
pub(crate) struct History {
    chunks: VecDeque<Chunk>,
    bytes: usize,
    /// The start is gone, so what is left may begin inside a character or an escape sequence.
    cut: bool,
}
impl History {
    pub(crate) fn push(&mut self, seq: u64, bytes: &[u8]) {
        self.bytes += bytes.len();
        match self.chunks.back_mut() {
            Some(last) if last.bytes.len() + bytes.len() <= CHUNK => {
                last.seq = seq;
                last.bytes.extend_from_slice(bytes);
            }
            last => {
                if let Some(full) = last {
                    full.bytes.shrink_to_fit();
                }
                let bytes = bytes.to_vec();
                self.chunks.push_back(Chunk { seq, bytes });
            }
        }
        while self.bytes > KEEP {
            let Some(old) = self.chunks.pop_front() else {
                break;
            };
            self.bytes -= old.bytes.len();
            self.cut = true;
        }
    }
    /// The frames to replay, oldest first. A cut history starts at its first whole line.
    pub(crate) fn frames(&self) -> impl Iterator<Item = (u64, Vec<u8>)> + '_ {
        self.chunks.iter().enumerate().map(|(index, chunk)| {
            let start = match index {
                0 if self.cut => chunk.bytes.iter().position(|b| *b == b'\n'),
                _ => None,
            };
            let from = start.map_or(0, |line_end| line_end + 1);
            (chunk.seq, chunk.bytes[from..].to_vec())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_echoed_one_by_one_share_an_entry() {
        let mut history = History::default();
        for seq in 1..=100_000 {
            history.push(seq, b"x");
        }
        assert!(history.chunks.len() <= 100_000 / CHUNK + 1);
        let frames: Vec<_> = history.frames().collect();
        assert_eq!(frames.iter().map(|f| f.1.len()).sum::<usize>(), 100_000);
        assert_eq!(frames.last().unwrap().0, 100_000);
    }

    #[test]
    fn a_cut_history_starts_at_a_whole_line() {
        let mut history = History::default();
        let line = "\x1b[32m한글 출력\x1b[0m 0123456789\r\n".as_bytes();
        let output = line.repeat(4 * 1024 * 1024 / line.len());
        // Frames end anywhere, inside characters too.
        for (seq, frame) in (1..).zip(output.chunks(30_001)) {
            history.push(seq, frame);
        }
        assert!(history.bytes <= KEEP && history.bytes > KEEP - 2 * CHUNK);
        let replay: Vec<u8> = history.frames().flat_map(|f| f.1).collect();
        assert!(replay.starts_with(line));
        assert!(output.ends_with(&replay));
    }

    #[test]
    fn an_uncut_history_keeps_its_first_line() {
        let mut history = History::default();
        history.push(1, b"prompt\r\n");
        history.push(2, b"next");
        let frames: Vec<_> = history.frames().collect();
        assert_eq!(frames, [(2, b"prompt\r\nnext".to_vec())]);
    }
}
