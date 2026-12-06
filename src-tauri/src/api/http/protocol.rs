use super::{EXCHANGE, INVALID, body::WireBody};
use crate::{net_tools::dial::ByteStream, storage::Result};
use hyper::{
    Request, Response, Version,
    body::Incoming,
    client::conn::{http1, http2},
    header,
    http::uri::Authority,
};
use hyper_util::rt::{TokioExecutor, TokioIo};
use tokio::task::JoinHandle;
use url::Url;

pub(super) enum Sender {
    Http1(http1::SendRequest<WireBody>),
    Http2(http2::SendRequest<WireBody>),
}

impl Sender {
    pub async fn handshake<S: ByteStream + 'static>(
        stream: S,
        http2: bool,
    ) -> Result<(Self, JoinHandle<()>)> {
        let stream = TokioIo::new(stream);
        if http2 {
            let (sender, driver) = http2::handshake(TokioExecutor::new(), stream)
                .await
                .map_err(|_| EXCHANGE)?;
            Ok((
                Self::Http2(sender),
                tokio::spawn(async move {
                    let _ = driver.await;
                }),
            ))
        } else {
            let (sender, driver) = http1::handshake(stream).await.map_err(|_| EXCHANGE)?;
            Ok((
                Self::Http1(sender),
                tokio::spawn(async move {
                    let _ = driver.await;
                }),
            ))
        }
    }
    pub fn closed(&self) -> bool {
        match self {
            Self::Http1(s) => s.is_closed(),
            Self::Http2(s) => s.is_closed(),
        }
    }
    pub async fn ready(&mut self) -> bool {
        match self {
            Self::Http1(s) => s.ready().await.is_ok(),
            Self::Http2(s) => s.ready().await.is_ok(),
        }
    }
    pub async fn send(
        &mut self,
        mut req: Request<WireBody>,
        url: &Url,
    ) -> Result<Response<Incoming>> {
        match self {
            Self::Http1(s) => s.send_request(req).await,
            Self::Http2(s) => {
                // HTTP/2's authority pseudo-header replaces the HTTP/1.1 Host field,
                // including a user's explicit virtual host override.
                let authority = req.headers_mut().remove(header::HOST).ok_or(INVALID)?;
                let authority = Authority::try_from(authority.as_bytes()).map_err(|_| INVALID)?;
                let mut uri = req.uri().clone().into_parts();
                uri.scheme = Some(url.scheme().parse().map_err(|_| INVALID)?);
                uri.authority = Some(authority);
                *req.uri_mut() = hyper::Uri::from_parts(uri).map_err(|_| INVALID)?;
                *req.version_mut() = Version::HTTP_2;
                s.send_request(req).await
            }
        }
        .map_err(|_| EXCHANGE.into())
    }
}
