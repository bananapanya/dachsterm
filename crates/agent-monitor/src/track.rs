//! Following one growing record file between polls: where it was read up to, and what its complete
//! lines said so far. Claude Code transcripts and Codex rollouts are both read this way.

use crate::discovery::{Chunk, ReadRequest};
use crate::lines::LineReader;

/// What a file's lines build up, line by line.
pub trait Lines {
    fn record(&mut self, line: &[u8]);
    /// What to start over with when the file was rewritten from its start.
    fn fresh(&self) -> Self;
}

pub struct Track<S> {
    pub path: String,
    pub offset: u64,
    pub size: u64,
    reader: LineReader,
    pub stats: S,
    /// Reading began partway through the file: totals cover only what was read.
    pub partial: bool,
}

impl<S: Lines> Track<S> {
    /// Starts `window` bytes before the end of a file of `size` bytes.
    pub fn new(path: &str, size: u64, window: u64, stats: S) -> Self {
        let start = size.saturating_sub(window);
        let reader = if start > 0 {
            LineReader::starting_mid_file()
        } else {
            LineReader::default()
        };
        Track {
            path: path.to_owned(),
            offset: start,
            size,
            reader,
            stats,
            partial: start > 0,
        }
    }

    pub fn request(&self, max: u64) -> Option<ReadRequest> {
        (self.offset < self.size).then(|| ReadRequest {
            path: self.path.clone(),
            offset: self.offset,
            max: max.min(self.size - self.offset),
        })
    }

    /// Takes in the size a listing found; a file smaller than what was read was rewritten.
    pub fn resize(&mut self, size: u64, window: u64) {
        self.size = self.size.max(size);
        if size < self.offset {
            *self = Track::new(&self.path, size, window, self.stats.fresh());
        }
    }

    pub fn apply(&mut self, chunk: &Chunk, window: u64) {
        if chunk.size < self.offset {
            // Rewritten from the start: read it again.
            *self = Track::new(&self.path, chunk.size, window, self.stats.fresh());
            return;
        }
        self.size = self.size.max(chunk.size);
        if chunk.offset != self.offset {
            return;
        }
        let stats = &mut self.stats;
        self.reader.feed(&chunk.bytes, |line| stats.record(line));
        self.offset += chunk.bytes.len() as u64;
    }
}
