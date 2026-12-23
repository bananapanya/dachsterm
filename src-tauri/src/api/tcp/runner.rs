use super::{
    Config, INVALID, LIMIT, Result, SourceArg, Spec, codec, collection, env, layout, layout_store,
    registered, session,
};
use crate::{
    AppState,
    api::{checks, commands::with_collection_state, vars},
    net_tools::dial::Dialer,
    storage::valid_host,
    ui_text::MessageKey as Msg,
};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub(in crate::api) struct RunResponse {
    pub elapsed_ms: f64,
    pub size: u64,
    pub checks: Vec<checks::Verdict>,
    pub sent_preview: String,
    pub received_preview: String,
}
pub(in crate::api) async fn run_request(
    app: &AppHandle,
    root: &str,
    path: &str,
    env: &str,
    doc: &Value,
    source: SourceArg,
    row: &BTreeMap<String, String>,
) -> Result<RunResponse> {
    let (root, path, environment, doc, row) = (
        root.to_owned(),
        path.to_owned(),
        env.to_owned(),
        doc.clone(),
        row.clone(),
    );
    let handle = app.clone();
    let (spec, bytes, rules, secret) = with_collection_state(app.clone(), move |state| {
        let dir = registered(&state.store, &root)?;
        let config: Config = serde_json::from_value(doc["tcp"].clone()).map_err(|_| INVALID)?;
        if config.port == 0
            || !valid_host(&config.host)
            || !(1..=600_000).contains(&config.timeout_ms)
        {
            return Err(INVALID.into());
        }
        config.framing.compile()?;
        let load = |name: &str| -> Result<_> {
            if name.is_empty() {
                Ok(None)
            } else {
                Ok(Some(layout_store::load(&dir, name)?.fields))
            }
        };
        let send_layout = load(&config.send_layout)?;
        let receive_layout = load(&config.receive_layout)?;
        let mut bindings = env::bindings(state, &dir, &path, &environment)?;
        for (k, v) in row {
            bindings.insert(
                k.clone(),
                vars::Binding {
                    value: v,
                    source: "runtime".into(),
                    secret: super::super::request::sensitive_name(&k),
                },
            );
        }
        let private = state
            .directory
            .join("api")
            .join(collection::identity(&dir)?.0);
        let template = doc["tcp"]["templates"]
            .as_array()
            .and_then(|v| v.first())
            .ok_or(INVALID)?;
        let mode = template["mode"].as_str().ok_or(INVALID)?;
        let text = template["content"].as_str().ok_or(INVALID)?;
        let mut value = if mode == "layout" {
            serde_json::from_str(text).map_err(|_| INVALID)?
        } else {
            Value::String(text.into())
        };
        if mode == "layout" {
            layout::defaults(send_layout.as_ref().ok_or(INVALID)?, &mut value)?;
        }
        let mut context: super::extract::Context =
            serde_json::from_value(doc.clone()).map_err(|_| INVALID)?;
        let capture = context.prepare(handle, &dir)?;
        let secret = context.render(bindings, &private, &mut value)?;
        let spec = Spec {
            context,
            capture,
            root: dir,
            selected: root,
            path,
            environment,
            config,
            send_layout,
            receive_layout,
        };
        let bytes = spec.encode(mode, &value)?;
        let rules: Vec<checks::Rule> = doc
            .get("checks")
            .map(|v| serde_json::from_value(v.clone()).map_err(|_| INVALID))
            .transpose()?
            .unwrap_or_default();
        if rules.len() > 128 {
            return Err(LIMIT.into());
        }
        Ok((spec, bytes, rules, secret))
    })
    .await?;
    let state = app.state::<AppState>();
    let connections = &state.connections;
    let (dialer, link) = match source {
        SourceArg::Local => (Dialer::Local, None),
        SourceArg::Remote { connection_id } => (
            Dialer::Remote(connections.net.dialer(connections, &connection_id)?),
            Some(connection_id),
        ),
    };
    let run = tokio::time::timeout(
        Duration::from_millis(spec.config.timeout_ms),
        exchange(&spec, &dialer, &bytes, &rules, secret),
    );
    match link {
        Some(id) => connections.net.while_active(&id, run).await,
        None => run.await,
    }
    .map_err(|_| Msg::NATIVE_API_HTTP_TIMEOUT)?
}
async fn exchange(
    spec: &Spec,
    dialer: &Dialer,
    bytes: &[u8],
    rules: &[checks::Rule],
    secret: bool,
) -> Result<RunResponse> {
    let start = Instant::now();
    let mut io = session::connect(spec, dialer).await?;
    let c = &spec.config;
    let sent_fields = spec
        .send_layout
        .as_ref()
        .map(|l| layout::decode(l, bytes, c.encoding))
        .transpose()?;
    let sent_text = c.encoding.decode(bytes).ok();
    let hide = secret
        || spec.capture.as_ref().is_some_and(|c| c.secret())
        || super::traffic::private(sent_fields.as_ref(), sent_text.as_deref());
    let key = if c.correlation.is_empty() {
        None
    } else {
        Some(
            sent_fields
                .as_ref()
                .and_then(|f| f[&c.correlation].as_str())
                .ok_or(INVALID)?
                .to_owned(),
        )
    };
    let frame = c.framing.compile()?.wrap(bytes.into())?;
    io.write_all(&frame)
        .await
        .map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
    io.flush().await.map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
    let mut framer = codec::Framer::new(c.framing.compile()?);
    let mut buf = vec![0; 16 * 1024];
    loop {
        let n = io
            .read(&mut buf)
            .await
            .map_err(|_| Msg::NATIVE_API_TCP_CLOSED)?;
        if n == 0 {
            return Err(Msg::NATIVE_API_TCP_CLOSED.into());
        }
        let mut response = None;
        framer.push(&buf[..n], |payload| {
            if response.is_some() {
                return Ok(());
            }
            let fields = spec
                .receive_layout
                .as_ref()
                .map(|l| layout::decode(l, payload, c.encoding))
                .transpose()?;
            if key.as_deref().is_some_and(|k| {
                fields.as_ref().and_then(|f| f[&c.correlation].as_str()) != Some(k)
            }) {
                return Ok(());
            }
            let elapsed_ms = start.elapsed().as_secs_f64() * 1000.;
            let text = c.encoding.decode(payload).ok();
            let masked = hide || super::traffic::private(fields.as_ref(), text.as_deref());
            let (sent_preview, received_preview) = if masked {
                ("••••".into(), "••••".into())
            } else {
                (
                    super::traffic::preview(sent_fields.as_ref(), sent_text.as_deref(), bytes),
                    super::traffic::preview(fields.as_ref(), text.as_deref(), payload),
                )
            };
            let result = checks::tcp(rules, text.as_deref(), fields.as_ref(), payload, elapsed_ms);
            let extracted = spec
                .capture
                .as_ref()
                .map(|cap| cap.select(fields.as_ref(), text.as_deref(), payload))
                .transpose()?;
            response = Some((
                extracted,
                RunResponse {
                    elapsed_ms,
                    size: payload.len() as u64,
                    checks: result,
                    sent_preview,
                    received_preview,
                },
            ));
            Ok(())
        })?;
        if let Some((values, mut result)) = response {
            if let (Some(cap), Some(values)) = (&spec.capture, values) {
                result.checks.extend(cap.store(spec, values).await?);
            }
            return Ok(result);
        }
    }
}
