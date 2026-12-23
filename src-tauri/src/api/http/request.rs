use super::{INVALID, MASK, body::WireBody, model::*};
use crate::{api::request::sensitive_name as private_name, storage::Result};
use base64::{Engine, engine::general_purpose::STANDARD};
use hyper::{
    HeaderMap, Method, Request, Uri,
    header::{self, HeaderName, HeaderValue},
};
use std::{path::Path, str::FromStr};
use url::{Position, Url};
use zeroize::Zeroizing;

pub(super) fn checked(url: Url) -> Result<Url> {
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(INVALID.into());
    }
    Ok(url)
}
fn redact(value: &str, secret: &str) -> String {
    if secret.is_empty() {
        value.to_owned()
    } else {
        value.replace(secret, MASK)
    }
}
pub(super) fn safe_url(url: &Url, auth: &Auth, secret: &str) -> String {
    // Keep original query ordering and percent-encoding for signatures and curl copies.
    let mut clean = redact(&url[..Position::AfterPath], secret);
    if let Some(query) = url.query() {
        clean.push('?');
        for (i, part) in query.split('&').enumerate() {
            if i != 0 {
                clean.push('&');
            }
            let Some((name, value)) = url::form_urlencoded::parse(part.as_bytes()).next() else {
                clean.push_str(part);
                continue;
            };
            if private_name(&name)
                || matches!(auth.kind, AuthKind::ApiKey) && name == auth.name
                || !secret.is_empty() && value.contains(secret)
            {
                clean.push_str(part.split('=').next().unwrap_or(""));
                clean.push('=');
                clean.push_str(MASK);
            } else {
                clean.push_str(part);
            }
        }
    }
    clean
}
pub(super) fn public_headers(headers: &HeaderMap, auth: &Auth, secret: &str) -> Vec<Header> {
    headers
        .iter()
        .map(|(name, value)| {
            let value = String::from_utf8_lossy(value.as_bytes());
            let display = if name == header::SET_COOKIE {
                let name = value.split_once('=').map_or("", |(name, _)| name);
                format!("{}={MASK}", redact(name, secret))
            } else if private_name(name.as_str())
                || matches!(auth.kind, AuthKind::ApiKey)
                    && name.as_str().eq_ignore_ascii_case(&auth.name)
            {
                MASK.into()
            } else {
                redact(&value, secret)
            };
            Header {
                name: name.to_string(),
                value: display,
            }
        })
        .collect()
}
fn add(headers: &mut HeaderMap, name: &str, value: &str, append: bool) -> Result<()> {
    let name = HeaderName::from_bytes(name.as_bytes()).map_err(|_| INVALID)?;
    let mut value = HeaderValue::from_bytes(value.as_bytes()).map_err(|_| INVALID)?;
    value.set_sensitive(private_name(name.as_str()));
    if append {
        headers.append(name, value);
    } else {
        headers.insert(name, value);
    }
    Ok(())
}

/// A Cookie row adds to the stored cookies. One of the same name replaces the stored one.
fn merge_cookies(stored: &str, row: &str) -> String {
    let name = |pair: &str| pair.split('=').next().unwrap_or("").trim().to_owned();
    let typed: Vec<String> = row.split(';').map(name).collect();
    stored
        .split(';')
        .map(str::trim)
        .filter(|pair| !pair.is_empty() && !typed.contains(&name(pair)))
        .chain(std::iter::once(row.trim()))
        .collect::<Vec<_>>()
        .join("; ")
}

pub(in crate::api) struct Exchange<'a> {
    pub digest: Option<header::HeaderValue>,
    pub url: Url,
    pub method: Method,
    pub include_body: bool,
    pub credentials: bool,
    pub input: &'a RequestInput,
    pub secret: &'a str,
}
impl<'a> Exchange<'a> {
    pub fn new(input: &'a RequestInput, secret: &'a str) -> Result<Self> {
        let mut url = checked(Url::parse(&input.url).map_err(|_| INVALID)?)?;
        url.set_fragment(None);
        let method = Method::from_bytes(input.method.as_bytes()).map_err(|_| INVALID)?;
        if method == Method::CONNECT {
            return Err(INVALID.into());
        }
        if matches!(input.auth.kind, AuthKind::ApiKey) {
            if input.auth.name.trim().is_empty() {
                return Err(INVALID.into());
            }
            if matches!(input.auth.location, KeyLocation::Query) {
                url.query_pairs_mut().append_pair(&input.auth.name, secret);
            }
        }
        Ok(Self {
            digest: None,
            url,
            method,
            include_body: true,
            credentials: true,
            input,
            secret,
        })
    }
    /// The address a `Location` names, or nothing when this client cannot go there: an app
    /// scheme such as `myapp://callback`, or a value that is not an address.
    pub fn target(&self, location: &HeaderValue) -> Option<Url> {
        let location = String::from_utf8_lossy(location.as_bytes());
        checked(self.url.join(&location).ok()?).ok()
    }
    /// Whether this request itself carried the value, so a `Location` holding it is an echo.
    fn sent(&self, value: &str) -> bool {
        let input = self.input;
        let query = |url: &str| {
            url.split_once('?').is_some_and(|(_, query)| {
                url::form_urlencoded::parse(query.as_bytes()).any(|(_, v)| v.contains(value))
            })
        };
        !value.is_empty()
            && (input.url.contains(value)
                || query(&input.url)
                || query(self.url.as_str())
                || input.body.text.contains(value)
                || input
                    .headers
                    .iter()
                    .chain(&input.body.rows)
                    .any(|row| row.enabled && row.value.contains(value)))
    }
    pub fn redirect(&mut self, mut next: Url, status: u16) -> Result<()> {
        self.digest = None;
        next.set_fragment(None);
        let to_get = (status == 303 && self.method != Method::HEAD)
            || (matches!(status, 301 | 302) && self.method == Method::POST);
        if next.origin() != self.url.origin() {
            let masks = &self.input.masks;
            let target = &next[Position::BeforeHost..Position::AfterPath];
            if !to_get && (masks.method || self.include_body && masks.body)
                || masks.contains_secret(target)
                || masks.encoded_secret(target)
            {
                return Err(crate::ui_text::MessageKey::NATIVE_API_VARS_PRIVATE_REDIRECT.into());
            }
            self.credentials = false;
            if let Some(query) = next.query() {
                // A Location may echo a credential-bearing query string back to us. A value the
                // server made itself, such as a presigned signature, is its own to pass on, and
                // the pairs that stay keep their order and encoding for that signature.
                let keep = query
                    .split('&')
                    .filter(|part| {
                        let Some((k, v)) = url::form_urlencoded::parse(part.as_bytes()).next()
                        else {
                            return true;
                        };
                        !(private_name(&k) && self.sent(&v))
                            && !self.input.masks.contains_secret(&k)
                            && !self.input.masks.contains_secret(&v)
                            && !(matches!(self.input.auth.kind, AuthKind::ApiKey)
                                && *k == self.input.auth.name)
                            && (self.secret.is_empty() || !v.contains(self.secret))
                    })
                    .collect::<Vec<_>>()
                    .join("&");
                next.set_query((!keep.is_empty()).then_some(&keep));
            }
        }
        if to_get {
            self.method = Method::GET;
            self.include_body = false;
        }
        self.url = next;
        Ok(())
    }
    pub async fn build(
        &self,
        root: &Path,
        jar: Option<String>,
    ) -> Result<(Request<WireBody>, Sent)> {
        let payload = self
            .input
            .body
            .build(root, self.include_body, self.secret)
            .await?;
        let uri = Uri::from_str(&self.url[Position::BeforePath..Position::AfterQuery])
            .map_err(|_| INVALID)?;
        let mut req = Request::builder()
            .method(&self.method)
            .uri(uri)
            .body(payload.body)
            .map_err(|_| INVALID)?;
        let headers = req.headers_mut();
        let authority = &self.url[Position::BeforeHost..Position::BeforePath];
        add(headers, "host", authority, false)?;
        add(
            headers,
            "user-agent",
            concat!("DachsTerm/", env!("CARGO_PKG_VERSION")),
            false,
        )?;
        let encoding = if self.input.settings.compression {
            "gzip, deflate, br"
        } else {
            "identity"
        };
        add(headers, "accept-encoding", encoding, false)?;
        if let Some(ty) = payload.content_type.as_deref() {
            add(headers, "content-type", ty, false)?;
        }
        if payload.length != 0
            || payload.content_type.is_some()
            || matches!(self.method, Method::POST | Method::PATCH | Method::PUT)
        {
            add(
                headers,
                "content-length",
                &payload.length.to_string(),
                false,
            )?;
        }
        if let Some(cookies) = &jar {
            add(headers, "cookie", cookies, false)?;
        }
        let mut overridden = std::collections::HashSet::new();
        for field in self.input.headers.iter().filter(|row| row.enabled) {
            let name = field.name.to_ascii_lowercase();
            if !self.credentials
                && (self.input.masks.header_values.contains(&name)
                    || !matches!(
                        name.as_str(),
                        "accept" | "accept-language" | "user-agent" | "content-type"
                    ))
            {
                continue;
            }
            if !self.include_body && name.starts_with("content-") {
                continue;
            }
            match name.as_str() {
                // Hyper owns message framing. Ambiguous duplicate lengths, transfer codings and
                // protocol upgrades cannot be represented as an ordinary request/response.
                "transfer-encoding" | "upgrade" | "trailer" | "proxy-connection" => {
                    return Err(INVALID.into());
                }
                "connection"
                    if !field.value.eq_ignore_ascii_case("close")
                        && !field.value.eq_ignore_ascii_case("keep-alive") =>
                {
                    return Err(INVALID.into());
                }
                "content-length"
                    if field.value.parse::<u64>().ok() != Some(payload.length)
                        || overridden.contains(&name) =>
                {
                    return Err(INVALID.into());
                }
                "host"
                    if hyper::http::uri::Authority::from_str(&field.value).is_err()
                        || field.value.contains('@')
                        || overridden.contains(&name) =>
                {
                    return Err(INVALID.into());
                }
                _ => {}
            }
            let append = !overridden.insert(name.clone());
            let merged;
            let value = match &jar {
                Some(stored) if name == "cookie" && !append => {
                    merged = merge_cookies(stored, &field.value);
                    &merged
                }
                _ => &field.value,
            };
            add(headers, &name, value, append)?;
        }
        if self.credentials {
            let auth = &self.input.auth;
            match auth.kind {
                AuthKind::Digest => {
                    if let Some(value) = &self.digest {
                        headers.insert(header::AUTHORIZATION, value.clone());
                    }
                }
                AuthKind::Basic => {
                    let pair = Zeroizing::new(format!("{}:{}", auth.username, self.secret));
                    let val = Zeroizing::new(format!("Basic {}", STANDARD.encode(pair.as_bytes())));
                    add(headers, "authorization", &val, false)?;
                }
                AuthKind::Bearer => add(
                    headers,
                    "authorization",
                    &Zeroizing::new(format!("Bearer {}", self.secret)),
                    false,
                )?,
                AuthKind::ApiKey if matches!(auth.location, KeyLocation::Header) => {
                    if matches!(
                        auth.name.to_ascii_lowercase().as_str(),
                        "host"
                            | "content-length"
                            | "transfer-encoding"
                            | "connection"
                            | "upgrade"
                            | "trailer"
                    ) {
                        return Err(INVALID.into());
                    }
                    add(headers, &auth.name, self.secret, false)?;
                }
                _ => {}
            }
        }
        let masks = &self.input.masks;
        let mut visible = public_headers(headers, &self.input.auth, self.secret);
        for header in &mut visible {
            if masks.header_values.contains(&header.name) || masks.url && header.name == "host" {
                header.value = MASK.into();
            } else {
                header.value = masks.redact(std::mem::take(&mut header.value));
            }
            if masks.header_names.contains(&header.name) {
                header.name = MASK.into();
            }
        }
        let sent = Sent {
            method: if masks.method {
                MASK.into()
            } else {
                self.method.to_string()
            },
            url: if masks.url {
                MASK.into()
            } else {
                masks.redact(safe_url(&self.url, &self.input.auth, self.secret))
            },
            headers: visible,
            body: if masks.body {
                MASK.into()
            } else {
                redact(&payload.preview, self.secret)
            },
        };
        Ok((req, sent))
    }
}
