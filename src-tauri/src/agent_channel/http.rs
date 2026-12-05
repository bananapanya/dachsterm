//! Just enough HTTP/1.1 for the channel's MCP endpoint: one request at a time on a connection,
//! with a known length, inside fixed limits on size and time. A client that breaks a limit gets a
//! short refusal and the connection closes; nothing it sent is kept.
use std::time::Duration;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    time::{Instant, timeout, timeout_at},
};

pub const MAX_HEAD: usize = 16 * 1024;
/// A message is at most 8 KiB of text; escaped in JSON it may take several times that.
pub const MAX_BODY: usize = 64 * 1024;
const MAX_HEADERS: usize = 48;
/// The whole request once its first byte came.
pub const REQUEST_TIME: Duration = Duration::from_secs(10);
/// A kept-alive connection with nothing to send.
pub const IDLE_TIME: Duration = Duration::from_secs(60);
const WRITE_TIME: Duration = Duration::from_secs(10);

pub struct Request {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub close: bool,
}
impl Request {
    /// The first value of a header, by its name in any case.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
    pub fn has(&self, name: &str) -> bool {
        self.header(name).is_some()
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    /// The client closed, or stayed quiet: nothing to answer.
    Closed,
    Bad,
    HeadTooLarge,
    BodyTooLarge,
    LengthRequired,
}
impl Failure {
    pub fn status(&self) -> Option<u16> {
        match self {
            Self::Closed => None,
            Self::Bad => Some(400),
            Self::HeadTooLarge => Some(431),
            Self::BodyTooLarge => Some(413),
            Self::LengthRequired => Some(411),
        }
    }
}

async fn fill<S: AsyncRead + Unpin>(
    stream: &mut S,
    buffer: &mut Vec<u8>,
    deadline: Instant,
) -> Result<(), Failure> {
    let mut chunk = [0u8; 4096];
    match timeout_at(deadline, stream.read(&mut chunk)).await {
        Ok(Ok(0)) | Ok(Err(_)) | Err(_) => Err(Failure::Closed),
        Ok(Ok(n)) => {
            buffer.extend_from_slice(&chunk[..n]);
            Ok(())
        }
    }
}

/// The next request on the connection. `buffer` keeps what came after it.
pub async fn read<S: AsyncRead + Unpin>(
    stream: &mut S,
    buffer: &mut Vec<u8>,
) -> Result<Request, Failure> {
    if buffer.is_empty() {
        let idle = Instant::now() + IDLE_TIME;
        fill(stream, buffer, idle).await?;
    }
    let deadline = Instant::now() + REQUEST_TIME;
    let (head, mut request, length) = loop {
        let mut headers = [httparse::EMPTY_HEADER; MAX_HEADERS];
        let mut parsed = httparse::Request::new(&mut headers);
        match parsed.parse(buffer) {
            Ok(httparse::Status::Complete(head)) => {
                let request = owned(&parsed)?;
                let length = body_length(&request)?;
                break (head, request, length);
            }
            Ok(httparse::Status::Partial) if buffer.len() > MAX_HEAD => {
                return Err(Failure::HeadTooLarge);
            }
            Ok(httparse::Status::Partial) => fill(stream, buffer, deadline).await?,
            Err(httparse::Error::TooManyHeaders) => return Err(Failure::HeadTooLarge),
            Err(_) => return Err(Failure::Bad),
        }
    };
    if head > MAX_HEAD {
        return Err(Failure::HeadTooLarge);
    }
    if length > MAX_BODY {
        return Err(Failure::BodyTooLarge);
    }
    while buffer.len() < head + length {
        fill(stream, buffer, deadline).await?;
    }
    request.body = buffer[head..head + length].to_vec();
    buffer.drain(..head + length);
    Ok(request)
}

fn owned(parsed: &httparse::Request) -> Result<Request, Failure> {
    let mut headers = Vec::with_capacity(parsed.headers.len());
    for header in parsed.headers.iter() {
        let value = std::str::from_utf8(header.value).map_err(|_| Failure::Bad)?;
        headers.push((header.name.to_owned(), value.trim().to_owned()));
    }
    let connection = |word: &str| {
        headers
            .iter()
            .filter(|(key, _)| key.eq_ignore_ascii_case("connection"))
            .any(|(_, value)| {
                value
                    .split(',')
                    .any(|token| token.trim().eq_ignore_ascii_case(word))
            })
    };
    let close = match parsed.version {
        Some(1) => connection("close"),
        _ => !connection("keep-alive"),
    };
    Ok(Request {
        method: parsed.method.ok_or(Failure::Bad)?.to_owned(),
        path: parsed.path.ok_or(Failure::Bad)?.to_owned(),
        headers,
        body: Vec::new(),
        close,
    })
}

/// Only a stated length is read. Chunked bodies are refused rather than parsed.
fn body_length(request: &Request) -> Result<usize, Failure> {
    if request.has("transfer-encoding") {
        return Err(Failure::LengthRequired);
    }
    let mut lengths = request
        .headers
        .iter()
        .filter(|(key, _)| key.eq_ignore_ascii_case("content-length"))
        .map(|(_, value)| value.parse::<usize>().map_err(|_| Failure::Bad));
    let first = lengths.next().transpose()?.unwrap_or(0);
    for other in lengths {
        if other? != first {
            return Err(Failure::Bad);
        }
    }
    Ok(first)
}

pub struct Reply {
    pub status: u16,
    pub content_type: Option<&'static str>,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
    pub close: bool,
}
impl Reply {
    /// A refusal with no body, which says nothing about the channel.
    pub fn empty(status: u16) -> Self {
        Self {
            status,
            content_type: None,
            headers: Vec::new(),
            body: Vec::new(),
            close: status >= 400,
        }
    }
    pub fn json(status: u16, value: &serde_json::Value) -> Self {
        Self {
            status,
            content_type: Some("application/json"),
            headers: Vec::new(),
            body: serde_json::to_vec(value).unwrap_or_default(),
            close: false,
        }
    }
    pub fn with(mut self, name: &'static str, value: String) -> Self {
        self.headers.push((name, value));
        self
    }
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        411 => "Length Required",
        413 => "Content Too Large",
        415 => "Unsupported Media Type",
        431 => "Request Header Fields Too Large",
        _ => "Error",
    }
}

pub fn encode(reply: &Reply) -> Vec<u8> {
    let mut head = format!("HTTP/1.1 {} {}\r\n", reply.status, reason(reply.status));
    if let Some(kind) = reply.content_type {
        head.push_str(&format!("Content-Type: {kind}\r\n"));
    }
    for (name, value) in &reply.headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str(&format!("Content-Length: {}\r\n", reply.body.len()));
    head.push_str("Cache-Control: no-store\r\n");
    if reply.close {
        head.push_str("Connection: close\r\n");
    }
    head.push_str("\r\n");
    let mut bytes = head.into_bytes();
    bytes.extend_from_slice(&reply.body);
    bytes
}

pub async fn write<S: AsyncWrite + Unpin>(stream: &mut S, reply: &Reply) -> bool {
    let bytes = encode(reply);
    let sent = async {
        stream.write_all(&bytes).await?;
        stream.flush().await
    };
    matches!(timeout(WRITE_TIME, sent).await, Ok(Ok(())))
}
