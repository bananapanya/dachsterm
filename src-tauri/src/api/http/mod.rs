//! A single HTTP/1.1 exchange and its redirect chain, measured on the Rust side.
mod body;
mod connection;
pub(super) mod model;
mod receive;
mod request;
#[cfg(test)]
mod tests;
mod tls;

use super::runtime::Cookies;
use crate::{storage::Result, ui_text::MessageKey as Msg};
use base64::{Engine, engine::general_purpose::STANDARD};
pub use connection::HttpEngine;
use connection::ms;
use hyper::{body::Body as _, header};
use model::Hop;
pub use model::{RequestInput, Response};
use request::{Exchange, public_headers};
use std::{
    path::Path,
    time::{Duration, Instant},
};

const MASK: &str = "••••";
const INVALID: Msg = Msg::NATIVE_API_HTTP_INVALID;
const EXCHANGE: Msg = Msg::NATIVE_API_HTTP_EXCHANGE;
impl HttpEngine {
    pub async fn send(
        &self,
        request: RequestInput,
        secret: &str,
        cookies: &Cookies,
        root: &Path,
        destination: Option<&Path>,
    ) -> Result<Response> {
        let settings = &request.settings;
        if !(1..=600_000).contains(&settings.timeout_ms)
            || !(1..=600_000).contains(&settings.connect_timeout_ms)
            || !(1..=50 * 1024 * 1024).contains(&settings.max_response_bytes)
            || settings.max_redirects > 30
        {
            return Err(INVALID.into());
        }
        tokio::time::timeout(
            Duration::from_millis(settings.timeout_ms),
            self.run(&request, secret, cookies, root, destination),
        )
        .await
        .map_err(|_| Msg::NATIVE_API_HTTP_TIMEOUT)?
    }
    async fn run(
        &self,
        input: &RequestInput,
        secret: &str,
        cookies: &Cookies,
        root: &Path,
        destination: Option<&Path>,
    ) -> Result<Response> {
        let started = Instant::now();
        let settings = &input.settings;
        let mut exchange = Exchange::new(input, secret)?;
        let mut timeline = Vec::new();
        let mut unverified = false;
        loop {
            let jar = if settings.cookies {
                cookies.header(&exchange.url).await?
            } else {
                None
            };
            let (req, sent) = exchange.build(root, jar).await?;
            let mut hop = Hop {
                url: sent.url.clone(),
                ..Hop::default()
            };
            let mut conn = self
                .connect(root, &exchange.url, settings, &mut hop)
                .await?;
            let begin = conn.begin();
            let response = conn.sender.send_request(req).await.map_err(|_| EXCHANGE)?;
            let (parts, body) = response.into_parts();
            let status = parts.status;
            hop.status = status.as_u16();
            unverified |= exchange.url.scheme() == "https" && !settings.verify_tls;
            let mut cookie_error = None;
            if settings.cookies {
                let values = parts
                    .headers
                    .get_all(header::SET_COOKIE)
                    .iter()
                    .filter_map(|v| v.to_str().ok().map(str::to_owned))
                    .collect::<Vec<_>>();
                if !values.is_empty()
                    && let Err(detail) = cookies.store(&exchange.url, values).await
                {
                    cookie_error = Some(Msg::NATIVE_API_HTTP_COOKIE.format(&[("detail", &detail)]));
                }
            }
            if cookie_error.is_none()
                && settings.follow_redirects
                && matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308)
                && let Some(location) = parts.headers.get(header::LOCATION)
            {
                if timeline.len() >= settings.max_redirects {
                    return Err(Msg::NATIVE_API_HTTP_REDIRECT.into());
                }
                conn.timings(&mut hop, begin);
                if body.is_end_stream() {
                    self.recycle(root, &exchange.url, settings, conn);
                }
                exchange.redirect(location.to_str().map_err(|_| INVALID)?, status.as_u16())?;
                timeline.push(hop);
                continue;
            }
            let received = receive::receive(body, settings.max_response_bytes, destination).await?;
            conn.timings(&mut hop, begin);
            timeline.push(hop);
            if received.complete {
                self.recycle(root, &exchange.url, settings, conn);
            }
            let mut headers = public_headers(&parts.headers, &input.auth, secret);
            for header in &mut headers {
                header.value = input.masks.redact(std::mem::take(&mut header.value));
            }
            return Ok(Response {
                status: status.as_u16(),
                reason: parts
                    .extensions
                    .get::<hyper::ext::ReasonPhrase>()
                    .map(|reason| String::from_utf8_lossy(reason.as_bytes()).into_owned())
                    .unwrap_or_else(|| status.canonical_reason().unwrap_or("").to_owned()),
                elapsed_ms: ms(started.elapsed()),
                size: received.size,
                truncated: received.truncated,
                body_base64: STANDARD.encode(received.preview),
                headers,
                raw_headers: parts.headers,
                sent,
                timeline,
                tls_unverified: unverified,
                cookie_error,
            });
        }
    }
}
