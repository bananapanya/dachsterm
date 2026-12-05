//! Bytes on the wire of the app's own connections. The OS keeps no per-process network count that
//! an unprivileged app can read on both platforms, so the app counts what it sends and receives
//! itself: the first TCP stream of an SSH route (jump hosts and every channel ride on it) and a
//! Telnet socket. FTP's data connections are opened inside its library and are not counted.
use std::collections::HashMap;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::task::{Context, Poll};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

/// Received and sent bytes of one connection. Each count also adds to the app's total.
#[derive(Default)]
pub struct Counter {
    received: AtomicU64,
    sent: AtomicU64,
}
impl Counter {
    pub fn received(&self, bytes: usize) {
        self.received.fetch_add(bytes as u64, Ordering::Relaxed);
        TOTAL.received.fetch_add(bytes as u64, Ordering::Relaxed);
    }
    pub fn sent(&self, bytes: usize) {
        self.sent.fetch_add(bytes as u64, Ordering::Relaxed);
        TOTAL.sent.fetch_add(bytes as u64, Ordering::Relaxed);
    }
    fn totals(&self) -> Totals {
        Totals {
            received: self.received.load(Ordering::Relaxed),
            sent: self.sent.load(Ordering::Relaxed),
        }
    }
}

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Totals {
    pub received: u64,
    pub sent: u64,
}

static TOTAL: Counter = Counter {
    received: AtomicU64::new(0),
    sent: AtomicU64::new(0),
};
/// Connection ID to its counter. The connection holds the counter; a closed one drops out.
static COUNTERS: LazyLock<Mutex<HashMap<String, Weak<Counter>>>> = LazyLock::new(Mutex::default);

/// The counter of connection `id`, made when it has none. A reconnect gets a new ID and starts
/// from zero.
pub fn counter(id: &str) -> Arc<Counter> {
    let mut counters = COUNTERS.lock().unwrap();
    counters.retain(|_, c| c.strong_count() > 0);
    if let Some(live) = counters.get(id).and_then(Weak::upgrade) {
        return live;
    }
    let made = Arc::new(Counter::default());
    counters.insert(id.to_string(), Arc::downgrade(&made));
    made
}

/// Every live connection's totals.
pub fn connections() -> HashMap<String, Totals> {
    let mut counters = COUNTERS.lock().unwrap();
    counters.retain(|_, c| c.strong_count() > 0);
    counters
        .iter()
        .filter_map(|(id, c)| Some((id.clone(), c.upgrade()?.totals())))
        .collect()
}

/// Everything counted since the app started, closed connections included.
pub fn total() -> Totals {
    TOTAL.totals()
}

/// A stream that counts the bytes read from and written to it.
pub struct Counted<T> {
    inner: T,
    counter: Arc<Counter>,
}
impl<T> Counted<T> {
    pub fn new(inner: T, counter: Arc<Counter>) -> Self {
        Self { inner, counter }
    }
}
impl<T: AsyncRead + Unpin> AsyncRead for Counted<T> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let result = Pin::new(&mut self.inner).poll_read(cx, buf);
        if let Poll::Ready(Ok(())) = result {
            self.counter.received(buf.filled().len() - before);
        }
        result
    }
}
impl<T: AsyncWrite + Unpin> AsyncWrite for Counted<T> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let result = Pin::new(&mut self.inner).poll_write(cx, buf);
        if let Poll::Ready(Ok(n)) = result {
            self.counter.sent(n);
        }
        result
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn counts_both_directions_and_drops_closed_connections() {
        let (near, mut far) = tokio::io::duplex(64);
        let id = "traffic-test-connection";
        let before = total();
        let mut stream = Counted::new(near, counter(id));
        stream.write_all(b"hello").await.unwrap();
        far.write_all(b"abc").await.unwrap();
        let mut read = [0; 3];
        stream.read_exact(&mut read).await.unwrap();
        assert_eq!(
            connections().get(id),
            Some(&Totals {
                received: 3,
                sent: 5
            })
        );
        // Other tests may count at the same time; this one's bytes are in the total.
        let after = total();
        assert!(after.received >= before.received + 3 && after.sent >= before.sent + 5);
        drop(stream);
        assert!(!connections().contains_key(id));
    }
}
