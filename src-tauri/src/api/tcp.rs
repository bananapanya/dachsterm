//! Interactive TCP sessions. Each tab owns one cancellable session or loopback responder.
mod codec;
pub(in crate::api) mod extract;
mod layout;
pub(crate) mod layout_store;
pub(crate) mod preview;
mod runner;
mod session;
pub(super) use runner::{RunResponse, run_request};
#[cfg(test)]
mod tests;
mod traffic;
use self::{
    codec::{Encoding, Framing},
    layout::Layout,
    traffic::{Log, Page},
};
use super::{collection, commands::with_collection_state, env, registered};
use crate::{
    AppState,
    net_tools::{SourceArg, dial::Dialer},
    storage::{Result, valid_host},
    ui_text::MessageKey as Msg,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State};
use tokio::sync::{mpsc, oneshot};
const INVALID: Msg = Msg::NATIVE_API_TCP_INVALID;
const LIMIT: Msg = Msg::NATIVE_API_TCP_LIMIT;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    host: String,
    port: u16,
    tls: bool,
    timeout_ms: u64,
    per_message: bool,
    encoding: Encoding,
    framing: Framing,
    send_layout: String,
    receive_layout: String,
    correlation: String,
    rules: Vec<Rule>,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".into(),
            port: 0,
            tls: false,
            timeout_ms: 10000,
            per_message: false,
            encoding: Default::default(),
            framing: Default::default(),
            send_layout: String::new(),
            receive_layout: String::new(),
            correlation: String::new(),
            rules: vec![],
        }
    }
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Rule {
    kind: String,
    pattern: String,
    #[serde(default)]
    field: String,
    mode: String,
    value: Value,
}

struct Message {
    bytes: Vec<u8>,
    secret: bool,
    checks: Vec<super::checks::Rule>,
    response: oneshot::Sender<Result<()>>,
}
struct Peer {
    tx: mpsc::Sender<Message>,
    stop: oneshot::Sender<()>,
    log: Arc<Mutex<Log>>,
    spec: Arc<Spec>,
}
struct Spec {
    context: extract::Context,
    capture: Option<extract::Capture>,
    root: PathBuf,
    selected: String,
    path: String,
    environment: String,
    config: Config,
    send_layout: Option<Layout>,
    receive_layout: Option<Layout>,
}
#[derive(Default)]
pub(super) struct Sessions(Mutex<HashMap<String, Peer>>);
impl Sessions {
    pub(super) fn shutdown(&self) {
        self.0.lock().unwrap().clear();
    }
    pub(super) fn close_collection(&self, root: &str) {
        self.0
            .lock()
            .unwrap()
            .retain(|_, p| p.spec.selected != root);
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn api_tcp_open(
    app: AppHandle,
    root: String,
    path: String,
    environment: String,
    config: Config,
    source: SourceArg,
    id: String,
    listener: bool,
    context: Option<extract::Context>,
) -> Result<()> {
    if uuid::Uuid::parse_str(&id).is_err()
        || !(1..=600_000).contains(&config.timeout_ms)
        || config.rules.len() > 128
        || !listener && (!valid_host(&config.host) || config.port == 0)
        || listener && (config.tls || !matches!(source, SourceArg::Local))
    {
        return Err(INVALID.into());
    }
    config.framing.compile()?;
    let handle = app.clone();
    let spec = with_collection_state(app.clone(), move |state| {
        let dir = registered(&state.store, &root)?;
        let load = |name: &str| -> Result<Option<Layout>> {
            if name.is_empty() {
                Ok(None)
            } else {
                Ok(Some(layout_store::load(&dir, name)?.fields))
            }
        };
        let send_layout = load(&config.send_layout)?;
        let receive_layout = load(&config.receive_layout)?;
        env::bindings(state, &dir, &path, &environment)?;
        let mut context = context.unwrap_or_default();
        let capture = context.prepare(handle, &dir)?;
        Ok(Arc::new(Spec {
            context,
            capture,
            root: dir,
            selected: root,
            path,
            environment,
            config,
            send_layout,
            receive_layout,
        }))
    })
    .await?;
    let state = app.state::<AppState>();
    let connections = state.connections.clone();
    let (dialer, link) = match source {
        SourceArg::Local => (Dialer::Local, None),
        SourceArg::Remote { connection_id } => (
            Dialer::Remote(connections.net.dialer(&connections, &connection_id)?),
            Some(connection_id),
        ),
    };
    let (stop, stopped) = oneshot::channel();
    let (tx, rx) = mpsc::channel(8);
    let log = Arc::new(Mutex::new(Log::default()));
    {
        let mut peers = state.api_runtime.tcp.0.lock().unwrap();
        if peers.len() >= 64 || peers.contains_key(&id) {
            return Err(LIMIT.into());
        }
        peers.insert(
            id,
            Peer {
                tx,
                stop,
                log: log.clone(),
                spec: spec.clone(),
            },
        );
    }
    tauri::async_runtime::spawn(async move {
        let work = session::run(spec, dialer, rx, log.clone(), listener);
        let work = async {
            match link {
                Some(id) => connections.net.while_active(&id, work).await,
                None => work.await,
            }
        };
        let result = tokio::select! {biased;_=stopped=>Ok(()),result=work=>result};
        log.lock().unwrap().ended(result.err());
    });
    Ok(())
}

#[tauri::command]
pub async fn api_tcp_write(
    app: AppHandle,
    id: String,
    mode: String,
    value: Value,
    checks: Option<Vec<super::checks::Rule>>,
) -> Result<()> {
    let checks = checks.unwrap_or_default();
    if checks.len() > 128
        || checks.iter().any(|r| {
            r.label.len() > 256
                || r.selector.len() > 4096
                || r.expected.len() > 8192
                || r.op.len() > 64
                || r.target.len() > 64
        })
    {
        return Err(LIMIT.into());
    }
    let (spec, tx) = {
        let state = app.state::<AppState>();
        let peers = state.api_runtime.tcp.0.lock().unwrap();
        let peer = peers.get(&id).ok_or(INVALID)?;
        (peer.spec.clone(), peer.tx.clone())
    };
    let (bytes, secret) = with_collection_state(app, move |state| {
        let dir = registered(&state.store, &spec.selected)?;
        if dir != spec.root {
            return Err(INVALID.into());
        }
        let bindings = env::bindings(state, &dir, &spec.path, &spec.environment)?;
        let mut value = value;
        if mode == "layout" {
            layout::defaults(spec.send_layout.as_ref().ok_or(INVALID)?, &mut value)?;
        }
        let private = state
            .directory
            .join("api")
            .join(collection::identity(&dir)?.0);
        let secret = spec.context.render(bindings, &private, &mut value)?;
        Ok((spec.encode(&mode, &value)?, secret))
    })
    .await?;
    let (response, done) = oneshot::channel();
    tx.try_send(Message {
        bytes,
        secret,
        checks,
        response,
    })
    .map_err(|error| match error {
        mpsc::error::TrySendError::Full(_) => LIMIT,
        // The session ended between the lookup and this send.
        mpsc::error::TrySendError::Closed(_) => Msg::NATIVE_API_TCP_CLOSED,
    })?;
    done.await.map_err(|_| INVALID)?
}
impl Spec {
    fn encode(&self, mode: &str, value: &Value) -> Result<Vec<u8>> {
        self.config
            .encoding
            .payload(self.send_layout.as_ref(), mode, value)
    }
}
#[tauri::command]
pub fn api_tcp_poll(state: State<'_, AppState>, id: String, after: u64) -> Result<Page> {
    let log = state
        .api_runtime
        .tcp
        .0
        .lock()
        .unwrap()
        .get(&id)
        .ok_or(INVALID)?
        .log
        .clone();
    Ok(log.lock().unwrap().page(after))
}
#[tauri::command]
pub fn api_tcp_close(state: State<'_, AppState>, id: String) {
    if let Some(peer) = state.api_runtime.tcp.0.lock().unwrap().remove(&id) {
        let _ = peer.stop.send(());
    }
}

#[tauri::command]
pub async fn api_tcp_export(app: AppHandle, format: String, text: String) -> Result<()> {
    if !matches!(format.as_str(), "text" | "hex" | "csv") || text.len() > 64 * 1024 * 1024 {
        return Err(LIMIT.into());
    }
    let extension = if format == "text" {
        "txt"
    } else {
        format.as_str()
    };
    let Some(chosen) = rfd::AsyncFileDialog::new()
        .set_file_name(format!("tcp.{extension}"))
        .save_file()
        .await
    else {
        return Ok(());
    };
    crate::blocking::blocking(app, move |_| {
        crate::maintenance::atomic_write(chosen.path(), text.as_bytes())
    })
    .await
}
