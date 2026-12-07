//! A user-started measurement of one HTTP endpoint. Every reported sample is a network exchange.
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use futures_util::{StreamExt, stream::FuturesUnordered};
use reqwest::{
    Client, Method, Url,
    header::{CONTENT_LENGTH, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue},
};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use suppaftp::tokio_rustls::rustls::crypto::ring;
use tauri::{State, ipc::Channel};
use tokio::{sync::Semaphore, time::Instant};
mod capture;
pub(crate) mod history;
mod pacing;
mod source;

static ACTIVE: Semaphore = Semaphore::const_new(1);
const MAX_BODY: usize = 2 * 1024 * 1024;
const INVALID: Msg = Msg::NATIVE_API_MEASURE_OPTIONS;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    url: String,
    count: usize,
    concurrency: usize,
    #[serde(default)]
    compare: bool,
    interval_ms: u64,
    #[serde(default)]
    method: Option<String>,
    #[serde(default)]
    body: String,
    #[serde(default)]
    content_type: String,
    #[serde(default)]
    headers: Vec<RequestHeader>,
    #[serde(default)]
    source: Option<source::MeasurementSource>,
}

#[derive(Clone, Deserialize)]
struct RequestHeader {
    name: String,
    value: String,
}

fn request_headers(rows: &[RequestHeader]) -> Result<HeaderMap> {
    let invalid = Msg::NATIVE_API_MEASURE_HEADERS;
    if rows.len() > 32
        || rows
            .iter()
            .map(|row| row.name.len() + row.value.len())
            .sum::<usize>()
            > 16 * 1024
    {
        return Err(invalid.into());
    }
    let mut headers = HeaderMap::new();
    for row in rows {
        let name = HeaderName::from_bytes(row.name.as_bytes()).map_err(|_| invalid)?;
        if matches!(
            name.as_str(),
            "host"
                | "content-length"
                | "transfer-encoding"
                | "connection"
                | "keep-alive"
                | "proxy-connection"
                | "proxy-authorization"
                | "upgrade"
                | "te"
                | "trailer"
                | "expect"
                | "content-type"
        ) {
            return Err(invalid.into());
        }
        let mut value = HeaderValue::from_bytes(row.value.as_bytes()).map_err(|_| invalid)?;
        value.set_sensitive(true);
        headers.append(name, value);
    }
    Ok(headers)
}

struct Target {
    url: Url,
    method: Method,
    body: String,
    content_type: String,
    headers: HeaderMap,
}

impl Options {
    fn target(&self) -> Result<Target> {
        let url = Url::parse(self.url.trim()).map_err(|_| INVALID)?;
        let method = Method::from_bytes(self.method.as_deref().unwrap_or("GET").as_bytes())
            .map_err(|_| INVALID)?;
        let accepts_body = matches!(method, Method::POST | Method::PUT | Method::PATCH);
        let mime = self
            .content_type
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if !matches!(url.scheme(), "http" | "https")
            || url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || self.url.len() > 8192
            || !(1..=600).contains(&self.count)
            || !(1..=32).contains(&self.concurrency)
            || self.interval_ms > 60_000
            || !matches!(
                method,
                Method::GET | Method::HEAD | Method::OPTIONS | Method::DELETE
            ) && !accepts_body
            || self.body.len() > 16 * 1024
            || (!self.body.is_empty() || !self.content_type.is_empty())
                && (!accepts_body
                    || !matches!(
                        mime.as_str(),
                        "application/json" | "text/plain" | "application/x-www-form-urlencoded"
                    )
                    || self.content_type.len() > 16 * 1024
                    || HeaderValue::from_bytes(self.content_type.as_bytes()).is_err())
        {
            return Err(INVALID.into());
        }
        Ok(Target {
            url,
            method,
            body: self.body.clone(),
            content_type: self.content_type.clone(),
            headers: request_headers(&self.headers)?,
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
    group: Group,
    group_elapsed_ms: f64,
    peak_in_flight: usize,
    completed_ms: f64,
    response: Option<capture::ResponseDetail>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
enum Group {
    Fixed,
    Baseline,
    Concurrent,
}

fn exchange_error(error: reqwest::Error) -> Msg {
    if error.is_timeout() {
        Msg::NATIVE_API_HTTP_TIMEOUT
    } else {
        Msg::NATIVE_API_HTTP_EXCHANGE
    }
}

async fn sample(
    client: &Client,
    target: &Target,
    index: usize,
    group: Group,
    group_start: Instant,
    run_start: Instant,
) -> Sample {
    let start = Instant::now();
    let mut status = None;
    let mut capture = None;
    let response = async {
        let mut request = client
            .request(target.method.clone(), target.url.clone())
            .headers(target.headers.clone());
        if !target.content_type.is_empty() {
            request = request.header(CONTENT_TYPE, &target.content_type);
        }
        if matches!(target.method, Method::POST | Method::PUT | Method::PATCH) {
            // The normal sender declares the byte length even for a zero-length POST.
            request = request
                .header(CONTENT_LENGTH, target.body.len())
                .body(target.body.clone());
        }
        let mut response = request.send().await.map_err(exchange_error)?;
        status = Some(response.status().as_u16());
        let received = capture.insert(capture::Capture::new(response.headers()));
        while let Some(chunk) = response.chunk().await.map_err(exchange_error)? {
            if received.add(&chunk) > MAX_BODY {
                return Err(Msg::NATIVE_API_MEASURE_BODY_LIMIT);
            }
        }
        Ok(())
    }
    .await;
    let finished = Instant::now();
    Sample {
        index,
        status,
        elapsed_ms: (finished - start).as_secs_f64() * 1000.0,
        completed_ms: (finished - run_start).as_secs_f64() * 1000.0,
        response: capture.map(|received| received.finish(response.is_err())),
        error: response.err().map(Msg::text),
        group,
        group_elapsed_ms: (finished - group_start).as_secs_f64() * 1000.0,
        peak_in_flight: 0,
    }
}

async fn measure(
    options: &Options,
    target: &Target,
    mut report: impl FnMut(Sample) -> Result<()>,
) -> Result<()> {
    let _ = ring::default_provider().install_default();
    let baseline = if options.compare && options.count >= 3 && options.concurrency > 1 {
        options.count / 2
    } else {
        0
    };
    let run_start = Instant::now();
    let mut next = 1;
    let mut pacing = pacing::RequestStarts::new(Duration::from_millis(options.interval_ms));
    let last = if baseline > 0 {
        Group::Concurrent
    } else {
        Group::Fixed
    };
    for (group, limit, slots) in [
        (Group::Baseline, baseline, 1),
        (last, options.count, options.concurrency),
    ] {
        if next > limit {
            continue;
        }
        // Each group starts with a fresh connection pool. They share the global deadline,
        // operation slot, request budget and pacing across the comparison boundary.
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(exchange_error)?;
        pacing.wait().await;
        let group_start = Instant::now();
        let mut pending = FuturesUnordered::new();
        let mut peak = 0;
        while next <= limit || !pending.is_empty() {
            tokio::select! {
                // Account for a completed response before admitting another request.
                biased;
                Some(result) = pending.next(), if !pending.is_empty() => {
                    let mut result: Sample = result;
                    let back_off = matches!(result.status, Some(429 | 503));
                    result.peak_in_flight = peak;
                    report(result)?;
                    if back_off {
                        return Ok(());
                    }
                }
                () = pacing.wait(), if next <= limit && pending.len() < slots => {
                    pacing.record(Instant::now());
                    peak = peak.max(pending.len() + 1);
                    pending.push(sample(&client, target, next, group, group_start, run_start));
                    next += 1;
                }
            }
        }
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RunEnd {
    Complete,
    Deadline,
    Stopped,
}

#[tauri::command]
pub async fn api_server_measure(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
    mut options: Options,
    on_event: Channel<Sample>,
) -> Result<RunEnd> {
    let _slot = ACTIVE
        .try_acquire()
        .map_err(|_| Msg::NATIVE_API_LOAD_BUSY)?;
    let mut run = state.api_runtime.start(id)?;
    let deadline = Instant::now() + Duration::from_secs(600);
    let target = tokio::select! {
        biased;
        _ = &mut run.stopped => return Ok(RunEnd::Stopped),
        _ = tokio::time::sleep_until(deadline) => return Ok(RunEnd::Deadline),
        target = async {
            if let Some(source) = options.source.take() {
                source::target(app.clone(), &options, source).await
            } else {
                options.target()
            }
        } => target?,
    };
    let mut record = history::RunRecord::new(&target);
    let started = Instant::now();
    let result = tokio::select! {
        biased;
        _ = &mut run.stopped => Ok(RunEnd::Stopped),
        _ = tokio::time::sleep_until(deadline) => Ok(RunEnd::Deadline),
        result = measure(&options, &target, |sample| {
            record.samples.push(history::TimedSample::from(&sample));
            on_event.send(sample).map_err(|_| Msg::NATIVE_API_REQUEST_CANCELLED.into())
        }) => result.map(|()| RunEnd::Complete),
    };
    record
        .save(
            app,
            &options,
            result.as_ref().ok(),
            started.elapsed().as_secs_f64() * 1000.,
        )
        .await?;
    result
}

#[cfg(test)]
mod tests;
