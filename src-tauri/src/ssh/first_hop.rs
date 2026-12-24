//! The first TCP connection of a route (CG.1): straight to the server, or through the HTTP CONNECT
//! or SOCKS5 proxy of the profile that owns it. Everything after it — jump hosts, SFTP, tunnels,
//! monitoring — rides on the SSH connection made over this stream.
use super::{AuthReply, Sink, proxy_command};
use crate::proxy_protocol::{http_connect, socks5};
use crate::storage::{Endpoint, MAX_PROXY_FIELD, Profile};
use crate::ui_text::MessageKey as Msg;
use crate::ui_text::{MessageKey, UiText};
use std::time::Duration;
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpStream,
    sync::mpsc,
    time::timeout,
};
use zeroize::Zeroizing;

pub(crate) trait Transport: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Transport for T {}

/// The stream an SSH handshake runs on, and a proxy command's standard error to explain a failure.
pub(crate) struct Opened {
    pub stream: Box<dyn Transport>,
    pub stderr: Option<proxy_command::Stderr>,
}

/// Opens the stream the SSH handshake of `p` runs on. `secret` is the saved proxy password; a
/// proxy with a user name and no saved password asks for one, for this connection only.
pub(crate) async fn open(
    p: &Profile,
    secret: Option<Zeroizing<String>>,
    sink: &Sink,
    replies: &mut mpsc::Receiver<AuthReply>,
) -> std::result::Result<Opened, UiText> {
    let limit = Duration::from_secs(p.timeout);
    let Some(proxy) = &p.proxy else {
        let stream = timeout(limit, TcpStream::connect((p.host.as_str(), p.port)))
            .await
            .map_err(|_| UiText::key(MessageKey::SSH_CONNECT_TIMEOUT))?
            .map_err(|_| UiText::key(MessageKey::SSH_UNREACHABLE))?;
        // Typing goes out a key at a time; Nagle would hold each key back for an ACK. The SSH
        // library sets this only on connections it opens itself.
        let _ = stream.set_nodelay(true);
        return Ok(Opened {
            stream: Box::new(stream),
            stderr: None,
        });
    };
    let Some(proxy) = proxy.endpoint() else {
        let command = proxy_command::expand(proxy.command().unwrap_or(""), p)?;
        let (stream, stderr) = proxy_command::spawn(&command)?;
        return Ok(Opened {
            stream: Box::new(stream),
            stderr: Some(stderr),
        });
    };
    let password = match secret {
        _ if proxy.username.is_empty() => None,
        Some(saved) => Some(saved),
        None => Some(ask(&proxy, sink, replies).await?),
    };
    if password.as_ref().is_some_and(|p| p.len() > MAX_PROXY_FIELD) {
        return Err(Msg::NATIVE_FIRST_HOP_PROXY_PASSWORD_MUST_BE_LESS.into());
    }
    let auth = password.as_ref().map(|pw| (proxy.username, pw.as_str()));
    // The profile's one timeout covers the proxy's TCP connection and its negotiation.
    timeout(limit, async {
        let mut stream = TcpStream::connect((proxy.host, proxy.port))
            .await
            .map_err(|_| {
                Msg::NATIVE_FIRST_HOP_CANNOT_CONNECT_TO_PROXY
                    .format(&[("host", &proxy.host), ("port", &proxy.port)])
            })?;
        let _ = stream.set_nodelay(true);
        if proxy.socks {
            socks5(&mut stream, &p.host, p.port, auth).await?;
        } else {
            http_connect(&mut stream, &p.host, p.port, auth).await?;
        }
        Ok::<_, UiText>(Opened {
            stream: Box::new(stream),
            stderr: None,
        })
    })
    .await
    .map_err(|_| Msg::NATIVE_FIRST_HOP_CONNECTION_TIME_THROUGH_THE_PROXY.to_string())?
}

async fn ask(
    proxy: &Endpoint<'_>,
    sink: &Sink,
    replies: &mut mpsc::Receiver<AuthReply>,
) -> std::result::Result<Zeroizing<String>, UiText> {
    crate::ssh_auth::ask_one(
        sink,
        replies,
        UiText::key(MessageKey::SSH_PROXY_TITLE),
        UiText::key(MessageKey::SSH_SECRET_HELP),
        UiText::with(
            MessageKey::SSH_PROXY_PASSWORD,
            [(
                "address",
                format!("{}@{}:{}", proxy.username, proxy.host, proxy.port).into(),
            )],
        ),
    )
    .await
}
