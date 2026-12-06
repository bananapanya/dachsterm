use hdrhistogram::Histogram;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metric {
    pub raw: Percentiles,
    pub count: u64,
    pub errors: u64,
    pub bytes: u64,
    pub sent_bytes: u64,
    pub mean: f64,
    pub p50: f64,
    pub p75: f64,
    pub p90: f64,
    pub p95: f64,
    pub p99: f64,
    pub p999: f64,
    pub max: f64,
    pub raw_p95: f64,
    pub statuses: BTreeMap<String, u64>,
    pub error_types: BTreeMap<String, u64>,
    pub histogram: Vec<(f64, u64)>,
}
#[derive(Default, Clone, Serialize)]
pub struct Percentiles {
    mean: f64,
    p50: f64,
    p75: f64,
    p90: f64,
    p95: f64,
    p99: f64,
    p999: f64,
    max: f64,
    histogram: Vec<(f64, u64)>,
}
fn bins(h: &Histogram<u64>) -> Vec<(f64, u64)> {
    h.iter_log(100, 2.)
        .map(|v| {
            (
                v.value_iterated_to() as f64 / 1000.,
                v.count_since_last_iteration(),
            )
        })
        .collect()
}
pub struct Sample {
    pub index: usize,
    pub status: u16,
    pub error: Option<&'static str>,
    pub sent: usize,
    pub received: usize,
    pub raw_us: u64,
    pub corrected_us: u64,
}
pub struct Distribution {
    raw: Histogram<u64>,
    corrected: Histogram<u64>,
    summary: Metric,
}
impl Default for Distribution {
    fn default() -> Self {
        let histogram =
            || Histogram::new_with_bounds(1, 600_000_000, 2).expect("valid measurement bounds");
        Self {
            raw: histogram(),
            corrected: histogram(),
            summary: Metric::default(),
        }
    }
}
impl Distribution {
    fn add(&mut self, s: &Sample) {
        self.raw.saturating_record(s.raw_us.max(1));
        self.corrected.saturating_record(s.corrected_us.max(1));
        let m = &mut self.summary;
        m.count += 1;
        m.bytes += s.received as u64;
        m.sent_bytes += s.sent as u64;
        if let Some(reason) = s.error {
            m.errors += 1;
            *m.error_types.entry(reason.into()).or_default() += 1;
        }
        if s.status != 0 {
            *m.statuses.entry(s.status.to_string()).or_default() += 1;
        }
    }
    pub fn snapshot(&self) -> Metric {
        let h = &self.corrected;
        let mut m = self.summary.clone();
        if h.is_empty() {
            return m;
        }
        let p = |q| h.value_at_quantile(q) as f64 / 1000.;
        m.mean = h.mean() / 1000.;
        m.p50 = p(0.5);
        m.p75 = p(0.75);
        m.p90 = p(0.9);
        m.p95 = p(0.95);
        m.p99 = p(0.99);
        m.p999 = p(0.999);
        m.max = h.max() as f64 / 1000.;
        m.raw_p95 = self.raw.value_at_quantile(0.95) as f64 / 1000.;
        let raw = &self.raw;
        let p = |q| raw.value_at_quantile(q) as f64 / 1000.;
        m.raw = Percentiles {
            mean: raw.mean() / 1000.,
            p50: p(0.5),
            p75: p(0.75),
            p90: p(0.9),
            p95: p(0.95),
            p99: p(0.99),
            p999: p(0.999),
            max: raw.max() as f64 / 1000.,
            histogram: bins(raw),
        };
        m.histogram = bins(h);
        m
    }
}
#[derive(Default)]
pub struct Stats {
    pub(super) samples: super::samples::Samples,
    pub all: Distribution,
    pub interval: Distribution,
    pub stage: Distribution,
    requests: BTreeMap<usize, Distribution>,
    recent: BTreeMap<usize, Distribution>,
}
impl Stats {
    pub fn add(&mut self, s: &Sample) {
        self.all.add(s);
        self.interval.add(s);
        self.stage.add(s);
        self.requests.entry(s.index).or_default().add(s);
        self.recent.entry(s.index).or_default().add(s);
    }
    pub fn by_request(&mut self, names: &[String], interval: bool) -> BTreeMap<String, Metric> {
        let source = if interval {
            &self.recent
        } else {
            &self.requests
        };
        let samples = source
            .iter()
            .map(|(i, d)| (names[*i].clone(), d.snapshot()))
            .collect();
        if interval {
            self.recent.clear();
        }
        samples
    }
}
