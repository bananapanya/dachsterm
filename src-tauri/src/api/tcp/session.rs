use super::{
    INVALID, LIMIT, Message, Result, Rule, Spec,
    codec::{self, Framer},
    traffic::Log,
};
use crate::{
    api::http::{model::Settings, tls},
    net_tools::dial::{ByteStream, Dialer},
    ui_text::MessageKey as Msg,
};
use serde_json::Value;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::{OnceCell, mpsc},
    task::JoinSet,
    time::timeout,
};

pub(super) async fn connect(spec: &Spec, dialer: &Dialer) -> Result<Box<dyn ByteStream>> {
    let c = &spec.config;
    let wait = Duration::from_millis(c.timeout_ms);
    timeout(wait, async {
        let io = dialer
            .dial(&c.host, c.port, wait)
            .await
            .map_err(|_| Msg::NATIVE_DIAL_FAILED_TO_CONNECT_TO_THIS)?
            .into_stream();
        if c.tls {
            Ok(tls::connect(
                io,
                &c.host,
                &spec.root,
                &Settings::default(),
                &OnceCell::new(),
                false,
            )
            .await?
            .stream)
        } else {
            Ok(io)
        }
    })
    .await
    .map_err(|_| Msg::NATIVE_API_HTTP_TIMEOUT)?
}
async fn send(
    io: &mut (impl AsyncWriteExt + Unpin),
    spec: &Spec,
    msg: Message,
    log: &Mutex<Log>,
) -> Result<()> {
    let result = async {
        let frame = spec.config.framing.compile()?.wrap(msg.bytes.clone())?;
        io.write_all(&frame)
            .await
            .map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
        io.flush().await.map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
        log.lock()
            .unwrap()
            .push(spec, true, &msg.bytes, msg.secret, msg.checks);
        Ok(())
    }
    .await;
    let _ = msg.response.send(result.clone());
    result
}
async fn client(
    spec: &Spec,
    dialer: &Dialer,
    mut rx: mpsc::Receiver<Message>,
    log: &Mutex<Log>,
) -> Result<()> {
    let wait = Duration::from_millis(spec.config.timeout_ms);
    if spec.config.per_message {
        log.lock().unwrap().ready(spec.config.port);
        while let Some(msg) = rx.recv().await {
            let mut io = match connect(spec, dialer).await {
                Ok(io) => io,
                Err(e) => {
                    let _ = msg.response.send(Err(e));
                    continue;
                }
            };
            send(&mut io, spec, msg, log).await?;
            timeout(wait, read(io, spec, log, true))
                .await
                .map_err(|_| Msg::NATIVE_API_HTTP_TIMEOUT)??;
        }
        Ok(())
    } else {
        let (reader, mut writer) = tokio::io::split(connect(spec, dialer).await?);
        log.lock().unwrap().ready(spec.config.port);
        let input = async {
            while let Some(msg) = rx.recv().await {
                timeout(wait, send(&mut writer, spec, msg, log))
                    .await
                    .map_err(|_| Msg::NATIVE_API_HTTP_TIMEOUT)??;
            }
            Ok(())
        };
        tokio::select! {result=input=>result,result=read(reader,spec,log,false)=>result}
    }
}
async fn read(
    mut io: impl AsyncReadExt + Unpin,
    spec: &Spec,
    log: &Mutex<Log>,
    once: bool,
) -> Result<()> {
    let mut buf = vec![0; 16 * 1024];
    let mut frames = Framer::new(spec.config.framing.compile()?);
    loop {
        let n = io
            .read(&mut buf)
            .await
            .map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
        if n == 0 {
            return if frames.complete() && !once {
                Ok(())
            } else {
                Err(Msg::NATIVE_API_TCP_CLOSED.into())
            };
        }
        let mut received = false;
        let mut captured = vec![];
        frames.push(&buf[..n], |payload| {
            let mut log = log.lock().unwrap();
            let secret = spec.capture.as_ref().is_some_and(|c| c.secret());
            let fields = log.push(spec, false, payload, secret, vec![]);
            let paired = log.last_paired();
            received |= paired;
            if paired && let Some(cap) = &spec.capture {
                if captured.len() >= 256 {
                    return Err(LIMIT.into());
                }
                captured.push((
                    log.begin_extract(),
                    cap.select(
                        fields.as_ref(),
                        spec.config.encoding.decode(payload).ok().as_deref(),
                        payload,
                    )?,
                ));
            }
            Ok(())
        })?;
        if let Some(capture) = &spec.capture {
            for (seq, values) in captured {
                let outcomes = capture.store(spec, values).await?;
                log.lock().unwrap().completed(seq, outcomes);
            }
        }
        if received && once {
            return Ok(());
        }
    }
}

enum Match {
    Text(regex::Regex),
    Hex(Vec<u8>),
    Field(String, String),
}
struct ResponseRule {
    test: Match,
    mode: String,
    value: Value,
}
impl ResponseRule {
    fn compile(r: &Rule) -> Result<Self> {
        let test = match r.kind.as_str() {
            "regex" => Match::Text(
                regex::RegexBuilder::new(&r.pattern)
                    .size_limit(128 * 1024)
                    .build()
                    .map_err(|_| INVALID)?,
            ),
            "hex" => Match::Hex(codec::hex(&r.pattern)?),
            "field" if !r.field.is_empty() => Match::Field(r.field.clone(), r.pattern.clone()),
            _ => return Err(INVALID.into()),
        };
        Ok(Self {
            test,
            mode: r.mode.clone(),
            value: r.value.clone(),
        })
    }
    fn matches(&self, bytes: &[u8], text: &str, fields: &Value) -> bool {
        match &self.test {
            Match::Text(re) => re.is_match(text),
            Match::Hex(v) => bytes.starts_with(v),
            Match::Field(k, v) => fields[k].as_str() == Some(v),
        }
    }
}
fn substitute(value: &mut Value, fields: &Value, depth: usize, budget: &mut usize) -> Result<()> {
    if depth > 16 {
        return Err(LIMIT.into());
    }
    match value {
        Value::String(text) => {
            let mut out = String::new();
            let mut rest = text.as_str();
            while let Some((prefix, tail)) = rest.split_once("{{request.") {
                let (name, suffix) = tail.split_once("}}").ok_or(INVALID)?;
                let add = fields[name].as_str().ok_or(INVALID)?;
                if out.len() + prefix.len() + add.len() > *budget {
                    return Err(LIMIT.into());
                }
                out.push_str(prefix);
                out.push_str(add);
                rest = suffix;
            }
            *budget = budget.checked_sub(out.len() + rest.len()).ok_or(LIMIT)?;
            out.push_str(rest);
            *text = out;
        }
        Value::Array(v) => {
            for item in v {
                substitute(item, fields, depth + 1, budget)?
            }
        }
        Value::Object(v) => {
            for item in v.values_mut() {
                substitute(item, fields, depth + 1, budget)?
            }
        }
        _ => (),
    }
    Ok(())
}
async fn respond(
    peer: u64,
    mut io: tokio::net::TcpStream,
    spec: Arc<Spec>,
    rules: Arc<Vec<ResponseRule>>,
    log: Arc<Mutex<Log>>,
) -> Result<()> {
    let mut buf = vec![0; 8192];
    let mut framer = Framer::new(spec.config.framing.compile()?);
    loop {
        let n = io
            .read(&mut buf)
            .await
            .map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
        if n == 0 {
            return Ok(());
        }
        let mut replies = Vec::new();
        let mut total = 0usize;
        framer.push(&buf[..n], |payload| {
            let fields = log
                .lock()
                .unwrap()
                .push_for(peer, &spec, false, payload, false, vec![])
                .unwrap_or(Value::Null);
            let text = spec.config.encoding.decode(payload).unwrap_or_default();
            if let Some(r) = rules.iter().find(|r| r.matches(payload, &text, &fields)) {
                let mut value = r.value.clone();
                let mut budget = codec::MAX_MESSAGE;
                substitute(&mut value, &fields, 0, &mut budget)?;
                let bytes = spec.encode(&r.mode, &value)?;
                total += bytes.len() + 64;
                if total > 2 * codec::MAX_MESSAGE || replies.len() >= 1024 {
                    return Err(LIMIT.into());
                }
                replies.push(bytes);
            }
            Ok(())
        })?;
        for bytes in replies {
            let frame = spec.config.framing.compile()?.wrap(bytes.clone())?;
            io.write_all(&frame)
                .await
                .map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
            log.lock()
                .unwrap()
                .push_for(peer, &spec, true, &bytes, false, vec![]);
            if spec.config.per_message {
                return Ok(());
            }
        }
    }
}
pub async fn run(
    spec: Arc<Spec>,
    dialer: Dialer,
    rx: mpsc::Receiver<Message>,
    log: Arc<Mutex<Log>>,
    listener: bool,
) -> Result<()> {
    if !listener {
        return client(&spec, &dialer, rx, &log).await;
    }
    drop(rx);
    let rules = Arc::new(
        spec.config
            .rules
            .iter()
            .map(ResponseRule::compile)
            .collect::<Result<Vec<_>>>()?,
    );
    let socket = TcpListener::bind(("127.0.0.1", spec.config.port))
        .await
        .map_err(crate::failure::disk)?;
    log.lock()
        .unwrap()
        .listening(socket.local_addr().map_err(crate::failure::disk)?.port());
    let mut peers = JoinSet::new();
    let mut peer = 0_u64;
    loop {
        tokio::select! {
            _=peers.join_next(),if !peers.is_empty()=>{},
            next=socket.accept(),if peers.len()<32=>{
                // A reset before accept fails that one accept, not the responder.
                let Ok((io,_))=next else{tokio::time::sleep(Duration::from_millis(50)).await;continue};
                peer=peer.wrapping_add(1);
                peers.spawn(respond(peer,io,spec.clone(),rules.clone(),log.clone()));
            }
        }
    }
}
