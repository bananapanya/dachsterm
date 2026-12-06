use super::{
    files,
    rules::{self, Context, Fields, Input, Reply, Spec},
};
use crate::{api::request::sensitive_name, storage::Result, ui_text::MessageKey as Msg};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    Request, Response,
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::TokioIo;
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    io,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use suppaftp::tokio_rustls::{
    TlsAcceptor,
    rustls::{
        ServerConfig,
        crypto::ring,
        pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, pem::PemObject},
    },
};
use tokio::{net::TcpListener, sync::oneshot, task::JoinSet};
const MAX: usize = 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    method: String,
    path: String,
    route: Option<usize>,
    rule: Option<usize>,
    status: u16,
    elapsed_ms: u64,
    time: String,
    upstream: bool,
    request_headers: Fields,
    request_body: String,
    response_body: String,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Traffic {
    origin: String,
    pub(super) port: u16,
    pub(super) remote_port: Option<u16>,
    pub(super) count: u64,
    log: VecDeque<Event>,
}
#[derive(Default)]
struct Memory {
    routes: HashMap<usize, u64>,
    rules: HashMap<(usize, usize), usize>,
    values: Fields,
}
pub(in crate::api) struct Service {
    spec: Spec,
    variables: Fields,
    files: HashMap<String, Bytes>,
    pub traffic: Arc<Mutex<Traffic>>,
    memory: Mutex<Memory>,
    sequences: super::super::vars::Sequences,
    tls: Option<TlsAcceptor>,
    client: reqwest::Client,
}

fn load_bytes(root: &Path, name: &str) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut bytes = vec![];
    let file = std::fs::File::open(files::resolve_attachment(root, name)?)
        .map_err(crate::failure::disk)?;
    file.take((MAX + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(crate::failure::disk)?;
    if bytes.len() > MAX {
        return Err(files::INVALID_METADATA.into());
    }
    Ok(bytes)
}
fn certificates(root: &Path, spec: &Spec) -> Result<Option<TlsAcceptor>> {
    if spec.protocol != "https" {
        return Ok(None);
    }
    let (chain, key) = if spec.certificate.is_empty() && spec.private_key.is_empty() {
        let id =
            rcgen::generate_simple_self_signed(vec!["localhost".into(), spec.bind.to_string()])
                .map_err(|_| files::INVALID_METADATA)?;
        (
            vec![id.cert.der().clone()],
            PrivatePkcs8KeyDer::from(id.signing_key.serialize_der()).into(),
        )
    } else {
        let chain = CertificateDer::pem_slice_iter(&load_bytes(root, &spec.certificate)?)
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| files::INVALID_METADATA)?;
        let raw = zeroize::Zeroizing::new(load_bytes(root, &spec.private_key)?);
        (
            chain,
            PrivateKeyDer::from_pem_slice(&raw).map_err(|_| files::INVALID_METADATA)?,
        )
    };
    let config = ServerConfig::builder_with_provider(Arc::new(ring::default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|_| files::INVALID_METADATA)?
        .with_no_client_auth()
        .with_single_cert(chain, key)
        .map_err(|_| files::INVALID_METADATA)?;
    Ok(Some(TlsAcceptor::from(Arc::new(config))))
}
fn response(status: u16, body: Bytes) -> Response<Full<Bytes>> {
    Response::builder()
        .status(status)
        .body(Full::new(body))
        .expect("validated status")
}
fn public_headers(h: &hyper::HeaderMap) -> Fields {
    h.iter()
        .take(64)
        .map(|(k, v)| {
            (
                k.to_string(),
                if sensitive_name(k.as_str()) {
                    "••••".into()
                } else {
                    v.to_str().unwrap_or("").chars().take(128).collect()
                },
            )
        })
        .collect()
}
fn public_body(body: &[u8]) -> String {
    // Opaque input can carry secrets without recognizable field names. Keep only structured previews.
    if body.len() > 8192 {
        return String::new();
    }
    let Ok(mut v) = serde_json::from_slice::<serde_json::Value>(body) else {
        return String::new();
    };
    fn mask(v: &mut serde_json::Value) {
        match v {
            serde_json::Value::Object(o) => {
                for (k, v) in o {
                    if sensitive_name(k) {
                        *v = "••••".into()
                    } else {
                        mask(v)
                    }
                }
            }
            serde_json::Value::Array(a) => a.iter_mut().for_each(mask),
            _ => (),
        }
    }
    mask(&mut v);
    v.to_string()
}
fn hop_header(k: &str) -> bool {
    matches!(
        k,
        "host"
            | "connection"
            | "content-length"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
    )
}
type Match = Option<(usize, usize, Reply)>;
impl Service {
    pub(super) async fn new(
        root: PathBuf,
        spec: Spec,
        variables: Fields,
        port: u16,
    ) -> Result<Arc<Self>> {
        tokio::task::spawn_blocking(move || {
            let tls = certificates(&root, &spec)?;
            let mut attachments = HashMap::new();
            let mut total = 0;
            for reply in spec
                .routes
                .iter()
                .flat_map(|r| &r.rules)
                .flat_map(|r| &r.responses)
            {
                if !reply.file.is_empty() && !attachments.contains_key(&reply.file) {
                    let bytes = load_bytes(&root, &reply.file)?;
                    total += bytes.len();
                    if total > 16 * MAX {
                        return Err(files::INVALID_METADATA.into());
                    }
                    attachments.insert(reply.file.clone(), bytes.into());
                }
            }
            // reqwest shares the ring provider used by the SSH and HTTP clients.
            let _ = ring::default_provider().install_default();
            let client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .no_proxy()
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|_| Msg::NATIVE_API_HTTP_EXCHANGE)?;
            let client_addr = match spec.bind {
                std::net::IpAddr::V4(ip) if ip.is_unspecified() => {
                    std::net::Ipv4Addr::LOCALHOST.into()
                }
                std::net::IpAddr::V6(ip) if ip.is_unspecified() => {
                    std::net::Ipv6Addr::LOCALHOST.into()
                }
                ip => ip,
            };
            let origin = format!(
                "{}://{}",
                spec.protocol,
                std::net::SocketAddr::new(client_addr, port)
            );
            Ok(Arc::new(Self {
                spec,
                variables,
                files: attachments,
                traffic: Arc::new(Mutex::new(Traffic {
                    origin,
                    port,
                    remote_port: None,
                    count: 0,
                    log: VecDeque::new(),
                })),
                memory: Mutex::default(),
                sequences: Default::default(),
                tls,
                client,
            }))
        })
        .await
        .map_err(|_| files::INVALID_METADATA)?
    }
    pub async fn listen(self: Arc<Self>, listener: TcpListener, mut stop: oneshot::Receiver<()>) {
        let mut tasks = JoinSet::new();
        loop {
            tokio::select! {biased;
                _=&mut stop=>break,
                Some(_)=tasks.join_next(),if !tasks.is_empty()=>(),
                result=listener.accept(),if tasks.len()<64=>{
                    let Ok((tcp,peer))=result else{break};
                    let service=self.clone();
                    tasks.spawn(async move{
                        let serve=async {
                            let socket:Box<dyn crate::net_tools::dial::ByteStream>=if let Some(tls)=&service.tls{match tls.accept(tcp).await{Ok(s)=>Box::new(s),Err(_)=>return}}else{Box::new(tcp)};
                            let handler=service_fn(move|r|service.clone().handle(r,peer));
                            let _=http1::Builder::new().max_buf_size(32768).serve_connection(TokioIo::new(socket),handler).await;
                        };
                        let _=tokio::time::timeout(Duration::from_secs(120),serve).await;
                    });
                }
            }
        }
        tasks.shutdown().await;
    }
    fn choose(&self, req: &Input<'_>) -> Result<Match> {
        let Some((route, params)) = rules::route(&self.spec.routes, req) else {
            return Ok(None);
        };
        let mut mem = self.memory.lock().unwrap();
        let count = mem.routes.entry(route).or_default();
        *count += 1;
        let ctx = Context {
            req,
            params,
            count: *count,
            variables: &self.variables,
            sequences: &self.sequences,
            now: jiff::Zoned::now(),
            dynamic: Default::default(),
        };
        let Some((idx, rule)) = self.spec.routes[route]
            .rules
            .iter()
            .enumerate()
            .find(|(_, r)| ctx.matches(r, &mem.values))
        else {
            return Ok(None);
        };
        let count = mem.rules.entry((route, idx)).or_default();
        let index = if rule.repeat_last {
            (*count).min(rule.responses.len() - 1)
        } else {
            *count % rule.responses.len()
        };
        *count = count.saturating_add(1);
        let mut reply = rule.responses[index].clone();
        for (k, v) in &rule.store {
            let key = ctx.render(k, &mem.values)?;
            let val = ctx.render(v, &mem.values)?;
            if key.len() > 256
                || val.len() > 8192
                || mem.values.len() >= 512 && !mem.values.contains_key(&key)
            {
                return Err(files::INVALID_METADATA.into());
            }
            mem.values.insert(key, val);
        }
        for k in &rule.remove {
            let key = ctx.render(k, &mem.values)?;
            mem.values.remove(&key);
        }
        reply.body = ctx.render(&reply.body, &mem.values)?;
        for v in reply.headers.values_mut() {
            *v = ctx.render(v, &mem.values)?;
        }
        Ok(Some((route, idx, reply)))
    }
    async fn forward(
        &self,
        parts: &hyper::http::request::Parts,
        body: Bytes,
    ) -> Result<(u16, hyper::HeaderMap, Bytes)> {
        let bad = Msg::NATIVE_API_HTTP_EXCHANGE;
        let mut url = url::Url::parse(&self.spec.upstream).map_err(|_| bad)?;
        let path = format!("{}{}", url.path().trim_end_matches('/'), parts.uri.path());
        url.set_path(&path);
        url.set_query(parts.uri.query());
        let mut req = self.client.request(parts.method.clone(), url);
        for (k, v) in &parts.headers {
            if !hop_header(k.as_str()) {
                req = req.header(k, v);
            }
        }
        let mut result = req.body(body).send().await.map_err(|_| bad)?;
        let status = result.status().as_u16();
        let headers = result.headers().clone();
        let mut bytes = Vec::new();
        while let Some(chunk) = result.chunk().await.map_err(|_| bad)? {
            if bytes.len() + chunk.len() > MAX {
                return Err(bad.into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok((status, headers, bytes.into()))
    }
    async fn handle(
        self: Arc<Self>,
        r: Request<Incoming>,
        peer: SocketAddr,
    ) -> std::result::Result<Response<Full<Bytes>>, io::Error> {
        let (parts, body) = r.into_parts();
        let Ok(bytes) = Limited::new(body, MAX).collect().await else {
            return Ok(response(413, Bytes::new()));
        };
        self.dispatch(parts, bytes.to_bytes(), peer, true).await
    }
    pub(super) fn available_for_measurement(&self) -> bool {
        self.spec.upstream.is_empty() && self.spec.bind.is_loopback()
    }
    /// Exercise the active listener's rules and state entirely in process. Even a
    /// nonmatching request cannot open a connection, follow a redirect, or use a proxy.
    pub(in crate::api) async fn measure(
        &self,
        r: Request<Bytes>,
    ) -> io::Result<Response<Full<Bytes>>> {
        if !self.available_for_measurement() {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let (parts, bytes) = r.into_parts();
        if bytes.len() > MAX {
            return Ok(response(413, Bytes::new()));
        }
        self.dispatch(parts, bytes, SocketAddr::from(([127, 0, 0, 1], 0)), false)
            .await
    }
    async fn dispatch(
        &self,
        parts: hyper::http::request::Parts,
        bytes: Bytes,
        peer: SocketAddr,
        forward: bool,
    ) -> io::Result<Response<Full<Bytes>>> {
        let since = Instant::now();
        let body = String::from_utf8_lossy(&bytes);
        let input = Input {
            method: parts.method.as_str(),
            path: parts.uri.path(),
            query: url::form_urlencoded::parse(parts.uri.query().unwrap_or("").as_bytes())
                .into_owned()
                .collect(),
            headers: &parts.headers,
            body: &body,
            ip: peer.ip(),
        };
        let mut route = None;
        let mut rule = None;
        let mut upstream = false;
        let (status, headers, out) = match self.choose(&input) {
            Err(_) => (500, hyper::HeaderMap::new(), Bytes::new()),
            Ok(Some((i, j, r))) => {
                route = Some(i);
                rule = Some(j);
                let delay = rand::random_range(r.delay_ms..=r.delay_ms.max(r.max_delay_ms));
                if delay > 0 {
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                }
                if r.error_percent > 0 && rand::random_range(0..100) < r.error_percent {
                    if r.error_mode == "timeout" {
                        tokio::time::sleep(Duration::from_secs(60)).await;
                    }
                    if r.error_mode != "status" {
                        return Err(io::ErrorKind::ConnectionAborted.into());
                    }
                    (500, hyper::HeaderMap::new(), Bytes::new())
                } else {
                    let mut headers = hyper::HeaderMap::new();
                    for (key, v) in r.headers {
                        if let (Ok(k), Ok(v)) = (
                            hyper::header::HeaderName::try_from(key),
                            hyper::header::HeaderValue::try_from(v),
                        ) && !hop_header(k.as_str())
                        {
                            headers.insert(k, v);
                        }
                    }
                    (
                        r.status,
                        headers,
                        self.files
                            .get(&r.file)
                            .cloned()
                            .unwrap_or_else(|| r.body.into()),
                    )
                }
            }
            Ok(None) if forward && !self.spec.upstream.is_empty() => {
                upstream = true;
                self.forward(&parts, bytes.clone()).await.unwrap_or((
                    502,
                    hyper::HeaderMap::new(),
                    Bytes::new(),
                ))
            }
            Ok(None) => (404, hyper::HeaderMap::new(), Bytes::new()),
        };
        if forward {
            let event = Event {
                method: parts.method.to_string(),
                path: input.path.chars().take(1024).collect(),
                route,
                rule,
                status,
                elapsed_ms: since.elapsed().as_millis() as u64,
                time: jiff::Timestamp::now().to_string(),
                upstream,
                request_headers: public_headers(input.headers),
                request_body: public_body(&bytes),
                response_body: public_body(&out),
            };
            {
                let mut t = self.traffic.lock().unwrap();
                t.count += 1;
                if t.log.len() >= 100 {
                    t.log.pop_front();
                }
                t.log.push_back(event);
            }
        }
        let mut res = response(status, out);
        for (k, v) in &headers {
            if !hop_header(k.as_str()) {
                res.headers_mut().append(k, v.clone());
            }
        }
        Ok(res)
    }
}
