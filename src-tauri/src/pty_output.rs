//! Output of a PTY on this PC, for a local shell and for a pod shell's `kubectl`, read into the
//! same pump as the SSH terminal (`terminal_output.rs`).
//!
//! Windows' console host hands its output over in pieces of about 100 bytes to 1KB, fewer and
//! larger only when nobody reads. Sending each as its own frame cost the window one round trip and
//! one drawing for each; the pump joins them.
use crate::terminal_output::Source;
use russh::ChannelMsg;
use std::io::Read;
use tokio::sync::mpsc;

const READ: usize = 32768;
/// Pieces read ahead of the pump. The pump holds up to a frame itself, so this only spares waking
/// it for each piece. Past it the read waits, and with it the program.
const AHEAD: usize = 8;

pub(crate) struct PtySource(mpsc::Receiver<Vec<u8>>);
impl Source for PtySource {
    async fn next(&mut self) -> Option<ChannelMsg> {
        let data = self.0.recv().await?.into();
        Some(ChannelMsg::Data { data })
    }
}

/// Reads the PTY on a thread of its own until it ends. `keep` turns a piece into what the window
/// gets, or drops it; an empty piece at the end asks for what it held back. Once the source is
/// dropped the rest is read and dropped: closing Windows'
/// console host can wait for its output to be read. A closed tab does not wait for that end: on
/// macOS a program left in the background keeps the PTY open for as long as it runs.
pub(crate) fn read(
    mut reader: Box<dyn Read + Send>,
    mut keep: impl FnMut(&[u8]) -> Option<Vec<u8>> + Send + 'static,
) -> PtySource {
    let (output, source) = mpsc::channel(AHEAD);
    std::thread::spawn(move || {
        let mut bytes = vec![0u8; READ];
        while let Ok(n @ 1..) = reader.read(&mut bytes) {
            if let Some(piece) = keep(&bytes[..n]) {
                let _ = output.blocking_send(piece);
            }
        }
        if let Some(rest) = keep(&[]).filter(|rest| !rest.is_empty()) {
            let _ = output.blocking_send(rest);
        }
    });
    PtySource(source)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::terminal_output::{Other, pump};
    use std::time::Duration;
    use tokio::sync::{oneshot, watch};

    /// Output in small pieces, as the console host writes it.
    struct Pieces {
        left: usize,
        size: usize,
        /// Dropped with the reader, when the read has ended.
        _ended: Option<oneshot::Sender<()>>,
    }
    impl Read for Pieces {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            let n = self.size.min(self.left);
            buffer[..n].fill(b'x');
            self.left -= n;
            Ok(n)
        }
    }

    #[tokio::test]
    async fn small_pieces_are_gathered_into_frames() {
        let pieces = Pieces {
            left: 1 << 20,
            size: 1024,
            _ended: None,
        };
        let mut source = read(Box::new(pieces), |piece| Some(piece.to_vec()));
        let (ack, mut acked) = watch::channel(0);
        let (frames, mut sent) = mpsc::unbounded_channel();
        // The window takes a moment for each frame.
        tokio::spawn(async move {
            while let Some((seq, _)) = sent.recv().await {
                tokio::time::sleep(Duration::from_millis(2)).await;
                let _ = ack.send(seq);
            }
        });
        let mut sizes = Vec::new();
        let send = |seq, bytes: Vec<u8>| {
            sizes.push(bytes.len());
            frames.send((seq, bytes)).map_err(|e| e.to_string())
        };
        pump(&mut source, &mut acked, send, |_| Other::Ignore, None)
            .await
            .unwrap();
        assert_eq!(sizes.iter().sum::<usize>(), 1 << 20, "bytes lost");
        assert!(sizes.len() < 100, "{} frames for 1MiB", sizes.len());
    }

    #[tokio::test]
    async fn the_rest_is_read_once_nobody_takes_it() {
        let (ended, done) = oneshot::channel();
        let pieces = Pieces {
            left: 1 << 20,
            size: 1024,
            _ended: Some(ended),
        };
        let source = read(Box::new(pieces), |piece| Some(piece.to_vec()));
        drop(source);
        tokio::time::timeout(Duration::from_secs(5), done)
            .await
            .expect("the read stopped with output left")
            .unwrap_err();
    }
}
