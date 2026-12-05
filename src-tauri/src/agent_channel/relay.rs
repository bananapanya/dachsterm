//! The WSL side of the channel. WSL 2 reaches its own 127.0.0.1, not this PC's, so an agent in a
//! WSL tab runs the app's executable through WSL interop as a stdio MCP server:
//! `dachsterm mcp-relay <port>`. It passes each line to the channel on this PC's 127.0.0.1 and
//! the answer back. The token comes from the variable `wsl.exe` was started with, which Windows
//! programs started from the tab inherit and Linux never sees.
use super::{TOKEN_VARIABLE, http::MAX_BODY};
use serde_json::{Value, json};
use std::{
    ffi::OsString,
    io::{BufRead, Read, Write},
    net::{SocketAddr, TcpStream},
    time::Duration,
};
use zeroize::Zeroizing;

const CONNECT_TIME: Duration = Duration::from_secs(5);
const ANSWER_TIME: Duration = Duration::from_secs(30);
const MAX_ANSWER: u64 = 4 * 1024 * 1024;

/// `Some(exit code)` when the app was started as the relay.
pub fn from_args(args: impl IntoIterator<Item = OsString>) -> Option<i32> {
    let mut args = args.into_iter().skip(1);
    if args.next()? != "mcp-relay" {
        return None;
    }
    let Some(port) = args
        .next()
        .and_then(|a| a.to_str()?.parse::<u16>().ok())
        .filter(|p| *p != 0)
    else {
        return Some(2);
    };
    let Ok(token) = std::env::var(TOKEN_VARIABLE).map(Zeroizing::new) else {
        let _ = writeln!(std::io::stderr(), "{TOKEN_VARIABLE} is not set");
        return Some(1);
    };
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    run(&mut stdin.lock(), &mut stdout.lock(), port, &token);
    Some(0)
}

struct Answer {
    status: u16,
    session: Option<String>,
    body: Vec<u8>,
}

/// One message as one HTTP request, on a connection of its own.
fn post(port: u16, token: &str, session: Option<&str>, body: &[u8]) -> std::io::Result<Answer> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, CONNECT_TIME)?;
    stream.set_read_timeout(Some(ANSWER_TIME))?;
    stream.set_write_timeout(Some(ANSWER_TIME))?;
    let mut head = Zeroizing::new(format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\n\
         Content-Type: application/json\r\nAccept: application/json, text/event-stream\r\n\
         Content-Length: {}\r\nConnection: close\r\n",
        body.len()
    ));
    if let Some(session) = session {
        head.push_str(&format!("Mcp-Session-Id: {session}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    let mut raw = Vec::new();
    stream.take(MAX_ANSWER).read_to_end(&mut raw)?;
    let mut headers = [httparse::EMPTY_HEADER; 32];
    let mut response = httparse::Response::new(&mut headers);
    let invalid = || std::io::Error::other("invalid answer");
    let httparse::Status::Complete(start) = response.parse(&raw).map_err(|_| invalid())? else {
        return Err(invalid());
    };
    let session = response
        .headers
        .iter()
        .find(|h| h.name.eq_ignore_ascii_case("mcp-session-id"))
        .and_then(|h| std::str::from_utf8(h.value).ok())
        .map(str::to_owned);
    Ok(Answer {
        status: response.code.ok_or_else(invalid)?,
        session,
        body: raw[start..].to_vec(),
    })
}

/// Reads newline-delimited JSON-RPC from `input` until it ends, as the stdio transport sends it.
pub(crate) fn run(input: &mut impl BufRead, output: &mut impl Write, port: u16, token: &str) {
    let mut session: Option<String> = None;
    let mut line = String::new();
    loop {
        line.clear();
        match input.read_line(&mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
        let message = line.trim();
        if message.is_empty() {
            continue;
        }
        let id = serde_json::from_str::<Value>(message)
            .ok()
            .and_then(|v| v.get("id").cloned())
            .filter(|id| !id.is_null());
        let answer = if message.len() > MAX_BODY {
            None
        } else {
            post(port, token, session.as_deref(), message.as_bytes()).ok()
        };
        let reply = match answer {
            Some(answer) if answer.status == 200 => {
                if answer.session.is_some() {
                    session = answer.session;
                }
                // Re-encoded so that it is one line, whatever the server's spacing.
                serde_json::from_slice::<Value>(&answer.body).ok()
            }
            Some(answer) if answer.status == 202 => continue,
            Some(answer) => id.map(|id| unavailable(id, &format!("HTTP {}", answer.status))),
            None => id.map(|id| unavailable(id, "no answer")),
        };
        if let Some(reply) = reply {
            let written = serde_json::to_writer(&mut *output, &reply).is_ok()
                && output.write_all(b"\n").is_ok()
                && output.flush().is_ok();
            if !written {
                return;
            }
        }
    }
}

fn unavailable(id: Value, why: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": -32000, "message": format!("DachsTerm agent channel unavailable ({why})") },
    })
}
