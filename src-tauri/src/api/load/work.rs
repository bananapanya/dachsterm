//! Each virtual user carries its own cookies and extracted values between iterations.
use super::{
    INVALID, Result,
    metrics::{Sample, Stats},
    model::{Row, Spec},
};
use crate::api::{
    checks, env, extraction,
    http::{
        self, Exchange,
        model::{AuthKind, BodyKind},
    },
    mock::server::Service,
    request, vars,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use http_body_util::{BodyExt, Limited};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Mutex, Weak},
    time::{Duration, Instant},
};
use tokio::time::sleep;
use zeroize::Zeroizing;

struct Template {
    input: Value,
    bindings: vars::Bindings,
}
pub(super) struct Work {
    pub spec: Spec,
    pub paths: Vec<String>,
    templates: Vec<Template>,
    scenarios: Vec<Vec<usize>>,
    root: PathBuf,
    service: Weak<Service>,
    sequences: vars::Sequences,
    pub stats: Mutex<Stats>,
    pub stopping: tokio::sync::watch::Sender<bool>,
}
#[derive(Default)]
pub(super) struct User {
    pub id: usize,
    values: Row,
    jar: cookie_store::CookieStore,
}
impl User {
    pub(super) fn new(id: usize) -> Self {
        Self {
            id,
            ..Default::default()
        }
    }
}
impl Work {
    pub fn new(
        state: &crate::AppState,
        root: &Path,
        service: Weak<Service>,
        spec: Spec,
    ) -> Result<Self> {
        let environment = spec.environment.clone();
        Self::compile(root, service, spec, |path| {
            env::bindings(state, root, path, &environment)
        })
    }
    pub(super) fn compile(
        root: &Path,
        service: Weak<Service>,
        spec: Spec,
        mut bindings: impl FnMut(&str) -> Result<vars::Bindings>,
    ) -> Result<Self> {
        let mut paths = Vec::new();
        let mut templates = Vec::new();
        let mut scenarios = Vec::new();
        let mut indices = HashMap::new();
        let mut input_bytes = 0;
        for scenario in &spec.scenarios {
            let mut steps = Vec::new();
            for path in &scenario.requests {
                let i = if let Some(i) = indices.get(path) {
                    *i
                } else {
                    if path.is_empty() || paths.len() >= 128 {
                        return Err(INVALID.into());
                    }
                    let snap = request::read(root, path)?;
                    let mut doc = snap.document;
                    if doc.get("tcp").is_some()
                        || matches!(doc["body"]["type"].as_str(), Some("binary" | "multipart"))
                    {
                        return Err(INVALID.into());
                    }
                    if matches!(doc["auth"]["type"].as_str(), None | Some("inherit")) {
                        doc["auth"] = snap.inherited_auth;
                    }
                    let own = doc["headers"].as_array().cloned().unwrap_or_default();
                    let mut rows = snap.inherited_headers;
                    rows.retain(|h| {
                        !own.iter().any(|r| {
                            r["enabled"] != false
                                && r["name"]
                                    .as_str()
                                    .zip(h["name"].as_str())
                                    .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b))
                        })
                    });
                    rows.extend(own);
                    doc["headers"] = Value::Array(rows);
                    let _: http::RequestInput =
                        serde_json::from_value(doc.clone()).map_err(|_| INVALID)?;
                    if matches!(doc["auth"]["type"].as_str(), Some("oauth2" | "digest")) {
                        return Err(INVALID.into());
                    }
                    let bindings = bindings(path)?;
                    input_bytes += doc.to_string().len()
                        + bindings
                            .iter()
                            .map(|(k, v)| k.len() + v.value.len())
                            .sum::<usize>();
                    if input_bytes > 16 * 1024 * 1024 {
                        return Err(INVALID.into());
                    }
                    let i = paths.len();
                    indices.insert(path.clone(), i);
                    paths.push(path.clone());
                    templates.push(Template {
                        input: doc,
                        bindings,
                    });
                    i
                };
                steps.push(i);
            }
            scenarios.push(steps);
        }
        Ok(Self {
            spec,
            root: root.into(),
            service,
            paths,
            templates,
            scenarios,
            sequences: Default::default(),
            stats: Default::default(),
            stopping: tokio::sync::watch::channel(false).0,
        })
    }
    fn scenario(&self) -> &[usize] {
        let mut draw =
            rand::random_range(0..self.spec.scenarios.iter().map(|s| s.weight).sum::<u32>());
        for (i, s) in self.spec.scenarios.iter().enumerate() {
            if draw < s.weight {
                return &self.scenarios[i];
            }
            draw -= s.weight;
        }
        unreachable!()
    }
    pub async fn iteration(
        &self,
        mut user: User,
        row: Option<usize>,
        scheduled: Instant,
        record: bool,
    ) -> User {
        let start = Instant::now();
        let mut stopping = self.stopping.subscribe();
        for (step, &index) in self.scenario().iter().enumerate() {
            if *stopping.borrow() {
                break;
            }
            if step > 0 {
                let think = self.spec.think(&self.paths[index]);
                if think > 0 {
                    tokio::select! {_=stopping.changed()=>break,_=sleep(Duration::from_millis(think))=>()}
                }
            }
            let began = Instant::now();
            let mut sample = Sample {
                index,
                status: 0,
                error: None,
                sent: 0,
                received: 0,
                raw_us: 0,
                corrected_us: 0,
            };
            let exchange = self.exchange(&mut user, row, &mut sample);
            match tokio::time::timeout(Duration::from_millis(self.spec.timeout_ms), exchange).await
            {
                Err(_) => sample.error = Some("timeout"),
                Ok(Err(reason)) => sample.error = Some(reason),
                Ok(Ok(())) => {}
            }
            let end = Instant::now();
            if sample.raw_us == 0 {
                sample.raw_us = (end - began).as_micros() as u64;
            }
            sample.corrected_us = sample.raw_us
                + if step == 0 {
                    began.saturating_duration_since(scheduled).as_micros() as u64
                } else {
                    0
                };
            if record {
                let mut stats = self.stats.lock().unwrap();
                stats.add(&sample);
                stats
                    .samples
                    .add(&sample, &self.paths[sample.index], self.spec.raw_samples);
            }
            tokio::task::yield_now().await;
        }
        let delay = Duration::from_millis(self.spec.pacing_ms).saturating_sub(start.elapsed());
        if !delay.is_zero() && !*stopping.borrow() {
            tokio::select! {_=stopping.changed()=>(),_=sleep(delay)=>()}
        }
        user
    }
    async fn exchange(
        &self,
        user: &mut User,
        row: Option<usize>,
        sample: &mut Sample,
    ) -> std::result::Result<(), &'static str> {
        let template = &self.templates[sample.index];
        let mut vars = template.bindings.clone();
        for (key, value) in row
            .into_iter()
            .flat_map(|i| self.spec.rows[i].iter())
            .chain(&user.values)
        {
            vars.insert(
                key.clone(),
                vars::Binding {
                    value: value.clone(),
                    secret: request::sensitive_name(key),
                    source: "runtime".into(),
                },
            );
        }
        let input = serde_json::from_value(template.input.clone()).map_err(|_| "request")?;
        let (input, secret) = vars::prepare_run(
            vars,
            input,
            Zeroizing::new(String::new()),
            &self.root,
            Some(&self.sequences),
        )
        .map_err(|_| "variables")?;
        if matches!(input.auth.kind, AuthKind::Digest | AuthKind::Oauth2)
            || matches!(input.body.kind, BodyKind::Binary | BodyKind::Multipart)
        {
            return Err("request");
        }
        let exchange = Exchange::new(&input, &secret).map_err(|_| "request")?;
        let cookies = input
            .settings
            .cookies
            .then(|| {
                user.jar
                    .get_request_values(&exchange.url)
                    .map(|(k, v)| format!("{k}={v}"))
                    .collect::<Vec<_>>()
                    .join("; ")
            })
            .filter(|s| !s.is_empty());
        let (req, sent) = exchange
            .build(&self.root, cookies)
            .await
            .map_err(|_| "request")?;
        let (parts, body) = req.into_parts();
        let body = Limited::new(body, 1024 * 1024)
            .collect()
            .await
            .map_err(|_| "request")?
            .to_bytes();
        sample.sent = body.len();
        let service = self.service.upgrade().ok_or("mockClosed")?;
        let began = Instant::now();
        let response = service
            .measure(hyper::Request::from_parts(parts, body))
            .await
            .map_err(|_| "mock")?;
        let (parts, body) = response.into_parts();
        let bytes = body.collect().await.map_err(|_| "mock")?.to_bytes();
        sample.raw_us = (began.elapsed().as_micros() as u64).max(1);
        sample.received = bytes.len();
        sample.status = parts.status.as_u16();
        if input.settings.cookies {
            for v in parts
                .headers
                .get_all(hyper::header::SET_COOKIE)
                .iter()
                .filter_map(|v| v.to_str().ok())
                .filter(|s| s.len() <= 4096)
            {
                if user.jar.iter_any().count() >= 64 {
                    return Err("cookies");
                }
                let _ = user.jar.parse(v, &exchange.url);
            }
        }
        if !input.extract.is_empty() || !input.checks.is_empty() {
            let response = http::Response {
                status: sample.status,
                raw_headers: parts.headers,
                reason: String::new(),
                oauth: None,
                elapsed_ms: sample.raw_us as f64 / 1000.,
                size: bytes.len() as u64,
                truncated: false,
                body_base64: STANDARD.encode(&bytes),
                decoded: false,
                headers: vec![],
                sent,
                timeline: vec![],
                tls_unverified: false,
                cookie_error: None,
            };
            let errors = extraction::apply(&input.extract, &response, |rule, value| {
                let size = user.values.values().map(String::len).sum::<usize>()
                    - user.values.get(&rule.name).map_or(0, String::len)
                    + value.len();
                if size > 64 * 1024
                    || value.len() > 16384
                    || (user.values.len() >= 128 && !user.values.contains_key(&rule.name))
                {
                    return Err(INVALID.into());
                }
                user.values.insert(rule.name.clone(), value.into());
                Ok(())
            });
            if !errors.is_empty() {
                return Err("extraction");
            }
            if checks::http(&input.checks, &response, &input.response_schemas)
                .iter()
                .any(|c| !c.passed)
            {
                return Err("assertion");
            }
        }
        if sample.status >= 400 {
            return Err("http");
        }
        Ok(())
    }
}
