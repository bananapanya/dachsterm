use super::{
    EXCHANGE, INVALID,
    body::WireBody,
    model::{Hop, Settings},
    tls,
};
use crate::{
    net_tools::dial::{ByteStream, Dialer, Failure},
    storage::Result,
    ui_text::MessageKey as Msg,
};
use hyper::client::conn::http1::{self, SendRequest};
use hyper_util::rt::TokioIo;
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{Arc, Mutex},
    task::{Context, Poll},
    time::{Duration, Instant},
};
use suppaftp::tokio_rustls::rustls::RootCertStore;
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    sync::OnceCell,
    task::JoinHandle,
    time::timeout,
};
use url::Url;

pub(super) fn ms(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.
}

#[derive(Default)]
struct Marks {
    last_write: Option<Instant>,
    first_read: Option<Instant>,
    last_read: Option<Instant>,
}
struct Measured {
    io: Box<dyn ByteStream>,
    marks: Arc<Mutex<Marks>>,
}
impl AsyncRead for Measured {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let result = Pin::new(&mut self.io).poll_read(cx, buf);
        if buf.filled().len() > before {
            let now = Instant::now();
            let mut marks = self.marks.lock().unwrap();
            marks.first_read.get_or_insert(now);
            marks.last_read = Some(now);
        }
        result
    }
}
impl AsyncWrite for Measured {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let result = Pin::new(&mut self.io).poll_write(cx, data);
        if matches!(result, Poll::Ready(Ok(n)) if n>0) {
            self.marks.lock().unwrap().last_write = Some(Instant::now());
        }
        result
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.io).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.io).poll_shutdown(cx)
    }
}

/// The HTTP driver and any pending upload are cancelled as soon as the request
/// future (or an idle pool entry) is dropped.
struct Driver(JoinHandle<()>);
impl Drop for Driver {
    fn drop(&mut self) {
        self.0.abort();
    }
}
pub(super) struct Connection {
    pub sender: SendRequest<WireBody>,
    driver: Driver,
    marks: Arc<Mutex<Marks>>,
    version: Option<String>,
    certificate: Option<String>,
}
impl Connection {
    pub fn begin(&self) -> Instant {
        *self.marks.lock().unwrap() = Marks::default();
        Instant::now()
    }
    pub fn timings(&self, hop: &mut Hop, start: Instant) {
        let marks = self.marks.lock().unwrap();
        let write = marks.last_write.unwrap_or(start);
        let read = marks.first_read.unwrap_or_else(Instant::now);
        hop.send_ms = ms(write.saturating_duration_since(start));
        hop.wait_ms = ms(read.saturating_duration_since(write));
        hop.tls_version.clone_from(&self.version);
        hop.certificate.clone_from(&self.certificate);
        hop.download_ms = ms(marks
            .last_read
            .unwrap_or(read)
            .saturating_duration_since(read));
    }
}

#[derive(PartialEq)]
struct Key {
    root: PathBuf,
    origin: String,
    verify: bool,
}
impl Key {
    fn new(root: &Path, url: &Url, settings: &Settings) -> Self {
        Self {
            root: root.into(),
            origin: url.origin().ascii_serialization(),
            verify: settings.verify_tls,
        }
    }
}
struct Idle {
    key: Key,
    conn: Connection,
    _expiry: Driver,
}
#[derive(Default)]
pub struct HttpEngine {
    idle: Mutex<VecDeque<Idle>>,
    roots: OnceCell<RootCertStore>,
}

impl HttpEngine {
    pub(crate) fn close_idle(&self) {
        self.idle.lock().unwrap().clear();
    }

    pub(super) async fn connect(
        &self,
        root: &Path,
        url: &Url,
        settings: &Settings,
        hop: &mut Hop,
    ) -> Result<Connection> {
        if settings.ca_file.is_empty() {
            let key = Key::new(root, url, settings);
            let candidate = {
                let mut idle = self.idle.lock().unwrap();
                idle.retain(|i| !i.conn.sender.is_closed());
                idle.iter()
                    .position(|i| i.key == key)
                    .and_then(|pos| idle.remove(pos))
            };
            if let Some(entry) = candidate {
                let mut conn = entry.conn;
                drop(entry._expiry);
                if conn.sender.ready().await.is_ok() {
                    hop.reused = true;
                    return Ok(conn);
                }
            }
        }
        let host = url
            .host_str()
            .ok_or(INVALID)?
            .trim_start_matches('[')
            .trim_end_matches(']');
        let port = url.port_or_known_default().ok_or(INVALID)?;
        let wait = Duration::from_millis(settings.connect_timeout_ms);
        let connect = async {
            let traced = Dialer::Local.dial_traced(host, port, wait).await;
            let stream = traced
                .result
                .map_err(|e| match e {
                    Failure::Unknown(detail) => detail,
                    Failure::TimedOut => Msg::NATIVE_API_HTTP_TIMEOUT.into(),
                    _ => Msg::NATIVE_DIAL_FAILED_TO_CONNECT_TO_THIS.into(),
                })?
                .into_stream();
            hop.connect_ms = ms(traced.took);
            hop.dns_ms = traced.resolved.map_or(0., |r| ms(r.took));
            let (stream, version, certificate) = if url.scheme() == "https" {
                let started = Instant::now();
                let details = tls::connect(
                    stream,
                    host,
                    settings.verify_tls,
                    root,
                    &settings.ca_file,
                    &self.roots,
                )
                .await?;
                hop.tls_ms = ms(started.elapsed());
                (details.stream, details.version, details.certificate)
            } else {
                (stream, None, None)
            };
            let marks = Arc::new(Mutex::new(Marks::default()));
            let stream = Measured {
                io: stream,
                marks: marks.clone(),
            };
            let (sender, driver) = http1::handshake(TokioIo::new(stream))
                .await
                .map_err(|_| EXCHANGE)?;
            let driver = Driver(tokio::spawn(async move {
                let _ = driver.await;
            }));
            Ok(Connection {
                sender,
                driver,
                marks,
                version,
                certificate,
            })
        };
        timeout(wait, connect)
            .await
            .map_err(|_| Msg::NATIVE_API_HTTP_TIMEOUT)?
    }
    pub(super) fn recycle(&self, root: &Path, url: &Url, settings: &Settings, conn: Connection) {
        if !settings.ca_file.is_empty() || conn.sender.is_closed() {
            return;
        }
        let driver = conn.driver.0.abort_handle();
        let expiry = Driver(tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(30)).await;
            driver.abort();
        }));
        let entry = Idle {
            key: Key::new(root, url, settings),
            conn,
            _expiry: expiry,
        };
        let mut idle = self.idle.lock().unwrap();
        if idle.len() >= 16 {
            idle.pop_front();
        }
        idle.push_back(entry);
    }
}
