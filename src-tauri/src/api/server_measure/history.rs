use super::{Group, Options, RunEnd, Sample, Target};
use crate::{blocking::blocking, storage::Result, ui_text::MessageKey as Msg};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TimedSample {
    index: usize,
    status: Option<u16>,
    elapsed_ms: f64,
    group: Group,
    group_elapsed_ms: f64,
    completed_ms: f64,
    peak_in_flight: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    response_bytes: Option<usize>,
    error: Option<&'static str>,
}

impl From<&Sample> for TimedSample {
    fn from(s: &Sample) -> Self {
        Self {
            index: s.index,
            status: s.status,
            elapsed_ms: s.elapsed_ms,
            group: s.group,
            group_elapsed_ms: s.group_elapsed_ms,
            completed_ms: s.completed_ms,
            peak_in_flight: s.peak_in_flight,
            response_bytes: s.response.as_ref().map(|r| r.bytes),
            // Only application-owned error categories are emitted by the measurement engine.
            error: s.error,
        }
    }
}

pub(super) struct RunRecord {
    pub(super) samples: Vec<TimedSample>,
    id: String,
    started: i64,
    url: String,
    method: String,
}

impl RunRecord {
    pub(super) fn new(target: &Target) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            started: jiff::Timestamp::now().as_millisecond(),
            url: target.url.origin().ascii_serialization(),
            method: target.method.to_string(),
            samples: Vec::new(),
        }
    }
    fn summary(&self, options: &Options, end: Option<&RunEnd>, elapsed_ms: f64) -> Value {
        let mut times: Vec<_> = self
            .samples
            .iter()
            .filter(|s| s.status.is_some() && s.error.is_none())
            .map(|s| s.elapsed_ms)
            .collect();
        times.sort_by(f64::total_cmp);
        let p95 = (!times.is_empty()).then(|| times[(times.len() * 95).div_ceil(100) - 1]);
        let errors = self
            .samples
            .iter()
            .filter(|s| s.error.is_some() || s.status.is_none_or(|code| code >= 400))
            .count();
        json!({
            "id":self.id, "started":self.started, "url":self.url, "method":self.method,
            "count":options.count,"concurrency":options.concurrency,"compare":options.compare,
            "completed":self.samples.len(),"elapsedMs":elapsed_ms,"p95":p95,"errors":errors,
            "phase":end.map_or(json!("failed"), |v| json!(v)),
        })
    }

    pub(super) async fn save(
        self,
        app: AppHandle,
        options: &Options,
        end: Option<&RunEnd>,
        elapsed_ms: f64,
    ) -> Result<()> {
        let summary = self.summary(options, end, elapsed_ms).to_string();
        let samples = serde_json::to_string(&self.samples)
            .map_err(|_| Msg::NATIVE_STORAGE_FAILED_TO_PERFORM_SESSION_DATABASE)?;
        blocking(app, move |state| {
            state.store.save_measurement(&self.id, &summary, &samples)
        })
        .await
    }
}

#[tauri::command]
pub async fn api_measure_history(app: AppHandle) -> Result<Vec<Value>> {
    blocking(app, |state| state.store.measurement_history()).await
}

#[tauri::command]
pub async fn api_measure_history_run(app: AppHandle, id: String) -> Result<Value> {
    blocking(app, move |state| state.store.measurement_run(&id)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::server_measure::capture::Capture;

    #[test]
    fn persisted_samples_have_numeric_metrics_without_endpoint_secrets_or_message_contents() {
        let options: Options = serde_json::from_value(json!({
            "count":2, "concurrency":1, "intervalMs":0, "method":"POST",
            "url":"https://example.test:8080/private-path?any=example-secret",
            "contentType":"text/plain", "body":"example-secret",
            "headers":[{"name":"X-Example","value":"example-secret"}]
        }))
        .unwrap();
        let mut record = RunRecord::new(&options.target().unwrap());
        let mut capture = Capture::new(&reqwest::header::HeaderMap::new());
        capture.add(b"example-secret");
        record.samples.push(TimedSample::from(&Sample {
            index: 1,
            status: Some(500),
            elapsed_ms: 25.,
            group: Group::Fixed,
            completed_ms: 30.,
            group_elapsed_ms: 30.,
            peak_in_flight: 1,
            response: Some(capture.finish(false)),
            error: None,
        }));
        let summary = record.summary(&options, Some(&RunEnd::Complete), 30.);
        assert_eq!(summary["url"], "https://example.test:8080");
        assert_eq!(summary["p95"], 25.);
        assert_eq!(summary["errors"], 1);
        let saved = json!({"summary":summary,"samples":record.samples});
        assert_eq!(saved["samples"][0]["responseBytes"], 14);
        assert!(saved["samples"][0].get("response").is_none());
        assert!(!saved.to_string().contains("example-secret"));
        assert!(!saved.to_string().contains("private-path"));
    }
}
