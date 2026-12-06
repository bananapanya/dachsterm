//! A user-started measurement of one HTTP endpoint. Every reported sample is a network exchange.
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use futures_util::{StreamExt, stream::FuturesUnordered};
use reqwest::{Client, Method, Url, header::CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use suppaftp::tokio_rustls::rustls::crypto::ring;
use tauri::{State, ipc::Channel};
use tokio::{sync::Semaphore, time::Instant};

static ACTIVE: Semaphore = Semaphore::const_new(1);
const MAX_BODY: usize = 2 * 1024 * 1024;
const INVALID: Msg = Msg::NATIVE_API_MEASURE_OPTIONS;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    url: String,
    count: usize,
    concurrency: usize,
    interval_ms: u64,
    #[serde(default)]
    method: Option<String>,
    #[serde(default)]
    body: String,
    #[serde(default)]
    content_type: String,
}

struct Target {
    url: Url,
    method: Method,
    body: String,
    content_type: String,
}

impl Options {
    fn target(&self) -> Result<Target> {
        let url = Url::parse(self.url.trim()).map_err(|_| INVALID)?;
        let method = Method::from_bytes(self.method.as_deref().unwrap_or("GET").as_bytes())
            .map_err(|_| INVALID)?;
        let accepts_body = matches!(method, Method::POST | Method::PUT | Method::PATCH);
        if !matches!(url.scheme(), "http" | "https")
            || url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || self.url.len() > 8192
            || !(1..=60).contains(&self.count)
            || !(1..=8).contains(&self.concurrency)
            || !(1000..=10000).contains(&self.interval_ms)
            || !matches!(
                method,
                Method::GET | Method::HEAD | Method::OPTIONS | Method::DELETE
            ) && !accepts_body
            || self.body.len() > 16 * 1024
            || !self.body.is_empty()
                && (!accepts_body
                    || !matches!(
                        self.content_type.as_str(),
                        "application/json" | "text/plain" | "application/x-www-form-urlencoded"
                    ))
        {
            return Err(INVALID.into());
        }
        Ok(Target {
            url,
            method,
            body: self.body.clone(),
            content_type: self.content_type.clone(),
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    index: usize,
    status: Option<u16>,
    elapsed_ms: f64,
    error: Option<&'static str>,
}

fn exchange_error(error: reqwest::Error) -> Msg {
    if error.is_timeout() {
        Msg::NATIVE_API_HTTP_TIMEOUT
    } else {
        Msg::NATIVE_API_HTTP_EXCHANGE
    }
}

async fn sample(client: &Client, target: &Target, index: usize) -> Sample {
    let start = Instant::now();
    let mut status = None;
    let response = async {
        let mut request = client.request(target.method.clone(), target.url.clone());
        if !target.body.is_empty() {
            request = request
                .header(CONTENT_TYPE, &target.content_type)
                .body(target.body.clone());
        }
        let mut response = request.send().await.map_err(exchange_error)?;
        status = Some(response.status().as_u16());
        let mut size = 0;
        while let Some(chunk) = response.chunk().await.map_err(exchange_error)? {
            size += chunk.len();
            if size > MAX_BODY {
                return Err(Msg::NATIVE_API_MEASURE_BODY_LIMIT);
            }
        }
        Ok(())
    }
    .await;
    Sample {
        index,
        status,
        elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
        error: response.err().map(Msg::text),
    }
}

async fn measure(
    options: &Options,
    target: &Target,
    report: impl Fn(Sample) -> Result<()>,
) -> Result<()> {
    let _ = ring::default_provider().install_default();
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(exchange_error)?;
    let mut next = 1;
    while next <= options.count {
        let batch_started = Instant::now();
        let mut pending = FuturesUnordered::new();
        let end = (next + options.concurrency).min(options.count + 1);
        for index in next..end {
            pending.push(sample(&client, target, index));
        }
        while let Some(result) = pending.next().await {
            let back_off = matches!(result.status, Some(429 | 503));
            report(result)?;
            if back_off {
                return Ok(());
            }
        }
        next = end;
        if next <= options.count {
            tokio::time::sleep_until(batch_started + Duration::from_millis(options.interval_ms))
                .await;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn api_server_measure(
    state: State<'_, AppState>,
    id: String,
    options: Options,
    on_event: Channel<Sample>,
) -> Result<()> {
    let target = options.target()?;
    let _slot = ACTIVE
        .try_acquire()
        .map_err(|_| Msg::NATIVE_API_LOAD_BUSY)?;
    let mut run = state.api_runtime.start(id)?;
    tokio::select! {
        biased;
        _ = &mut run.stopped => Ok(()),
        _ = tokio::time::sleep(Duration::from_secs(60)) => Err(Msg::NATIVE_API_MEASURE_DEADLINE.into()),
        result = measure(&options, &target, |sample| {
            on_event.send(sample).map_err(|_| Msg::NATIVE_API_REQUEST_CANCELLED.into())
        }) => result,
    }
}
