use super::{
    INVALID,
    model::{Hop, HttpVersion, Settings},
    protocol::Sender,
    tls,
};
use crate::{
    net_tools::dial::{ByteStream, Dialer},
    storage::Result,
    ui_text::MessageKey as Msg,
};
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{Arc, Mutex, Weak},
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
    pub sender: Sender,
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

struct Key {
    // Weak identity distinguishes SSH logins even when a link ID is used again.
    ssh: Weak<russh::client::Handle<crate::ssh::Host>>,
    root: PathBuf,
    origin: String,
    verify: bool,
    http_version: HttpVersion,
}
impl Key {
    fn new(root: &Path, url: &Url, settings: &Settings, dialer: &Dialer) -> Self {
        Self {
            ssh: match dialer {
                Dialer::Local => Weak::new(),
                Dialer::Remote(remote) => Arc::downgrade(remote.handle()),
            },
            root: root.into(),
            origin: url.origin().ascii_serialization(),
            verify: settings.verify_tls.unwrap_or(true),
            http_version: settings.http_version,
        }
    }
}
impl PartialEq for Key {
    fn eq(&self, other: &Self) -> bool {
        self.ssh.ptr_eq(&other.ssh)
            && self.root == other.root
            && self.origin == other.origin
            && self.verify == other.verify
            && self.http_version == other.http_version
    }
}
/// A proxy applies to this computer only; a remote origin dials the server itself.
fn proxied(settings: &Settings, dialer: &Dialer) -> bool {
    settings.proxy.is_some() && matches!(dialer, Dialer::Local)
}

struct Idle {
    key: Key,
    conn: Connection,
    _expiry: Driver,
}
#[derive(Default)]
pub struct HttpEngine {
    pub(super) tokens: super::oauth::Cache,
    idle: Mutex<VecDeque<Idle>>,
    roots: OnceCell<RootCertStore>,
}

impl HttpEngine {
    pub(crate) fn close_idle(&self) {
        self.tokens.clear();
        self.idle.lock().unwrap().clear();
    }

    pub(super) async fn connect(
        &self,
        root: &Path,
        url: &Url,
        settings: &Settings,
        dialer: &Dialer,
        hop: &mut Hop,
    ) -> Result<Connection> {
        if settings.ca_file.is_empty()
            && !proxied(settings, dialer)
            && settings.client_certificates.is_empty()
        {
            let key = Key::new(root, url, settings, dialer);
            let candidate = {
                let mut idle = self.idle.lock().unwrap();
                idle.retain(|i| !i.conn.sender.closed());
                idle.iter()
                    .position(|i| i.key == key)
                    .and_then(|pos| idle.remove(pos))
            };
            if let Some(entry) = candidate {
                let mut conn = entry.conn;
                drop(entry._expiry);
                if conn.sender.ready().await {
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
            let stream =
                super::transport::open(dialer, host, port, settings.proxy.as_ref(), wait, hop)
                    .await?;
            let (stream, version, certificate, http2) = if url.scheme() == "https" {
                let started = Instant::now();
                let details = tls::connect(stream, host, root, settings, &self.roots, true).await?;
                hop.tls_ms = ms(started.elapsed());
                (
                    details.stream,
                    details.version,
                    details.certificate,
                    details.http2,
                )
            } else {
                (stream, None, None, false)
            };
            let marks = Arc::new(Mutex::new(Marks::default()));
            let stream = Measured {
                io: stream,
                marks: marks.clone(),
            };
            let (sender, task) = Sender::handshake(stream, http2).await?;
            let driver = Driver(task);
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
    pub(super) fn recycle(
        &self,
        root: &Path,
        url: &Url,
        settings: &Settings,
        dialer: &Dialer,
        conn: Connection,
    ) {
        if !settings.ca_file.is_empty()
            || proxied(settings, dialer)
            || !settings.client_certificates.is_empty()
            || conn.sender.closed()
        {
            return;
        }
        let driver = conn.driver.0.abort_handle();
        let expiry = Driver(tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(30)).await;
            driver.abort();
        }));
        let entry = Idle {
            key: Key::new(root, url, settings, dialer),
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
