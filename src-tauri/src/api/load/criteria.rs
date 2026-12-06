use super::metrics::Metric;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    #[serde(default)]
    pub path: String,
    pub metric: String,
    pub op: String,
    pub value: f64,
    #[serde(default)]
    pub stop: bool,
    #[serde(default)]
    pub grace_seconds: u32,
}
impl Rule {
    pub(super) fn valid(&self) -> bool {
        self.value.is_finite()
            && self.path.len() <= 4096
            && self.grace_seconds <= 86400
            && matches!(
                self.metric.as_str(),
                "p50"
                    | "p90"
                    | "p95"
                    | "p99"
                    | "mean"
                    | "max"
                    | "errorPercent"
                    | "rps"
                    | "baselineP95"
            )
            && matches!(self.op.as_str(), "lt" | "lte" | "gt" | "gte")
    }
    fn read(&self, m: &Metric, seconds: f64, baseline: Option<f64>) -> Option<f64> {
        if m.count == 0 && self.metric != "rps" {
            return None;
        }
        Some(match self.metric.as_str() {
            "p50" => m.p50,
            "p90" => m.p90,
            "p95" => m.p95,
            "p99" => m.p99,
            "mean" => m.mean,
            "max" => m.max,
            "errorPercent" => 100. * m.errors as f64 / m.count as f64,
            "rps" => m.count as f64 / seconds.max(0.001),
            "baselineP95" => (m.p95 / baseline.filter(|v| *v > 0.)? - 1.) * 100.,
            _ => return None,
        })
    }
    fn satisfies(&self, n: f64) -> bool {
        match self.op.as_str() {
            "lt" => n < self.value,
            "lte" => n <= self.value,
            "gt" => n > self.value,
            "gte" => n >= self.value,
            _ => false,
        }
    }
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    pub actual: Option<f64>,
    pub passed: Option<bool>,
    pub stopped: bool,
}
#[derive(Default)]
pub struct Window {
    since: Option<f64>,
    stopped: bool,
}
pub struct Reading<'a> {
    pub all: &'a Metric,
    pub requests: &'a BTreeMap<String, Metric>,
    pub seconds: f64,
}
impl Reading<'_> {
    fn get(&self, rule: &Rule, base: Option<f64>) -> Option<f64> {
        let m = if rule.path.is_empty() {
            self.all
        } else {
            self.requests.get(&rule.path)?
        };
        rule.read(m, self.seconds, base)
    }
}
impl Window {
    pub fn observe(
        &mut self,
        rule: &Rule,
        elapsed: f64,
        base: Option<f64>,
        recent: &Reading<'_>,
        cumulative: &Reading<'_>,
        running: bool,
    ) -> Verdict {
        if running && rule.stop {
            if recent.get(rule, base).is_some_and(|v| !rule.satisfies(v)) {
                let since = *self.since.get_or_insert((elapsed - recent.seconds).max(0.));
                self.stopped |= elapsed - since >= f64::from(rule.grace_seconds);
            } else {
                self.since = None;
            }
        }
        let actual = cumulative.get(rule, base);
        Verdict {
            actual,
            passed: actual.map(|v| !self.stopped && rule.satisfies(v)),
            stopped: self.stopped,
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn consecutive_failure_honors_grace_and_remains_in_verdict() {
        let mut state = Window::default();
        let rule = Rule {
            metric: "p95".into(),
            path: String::new(),
            op: "lt".into(),
            value: 5.,
            stop: true,
            grace_seconds: 2,
        };
        let data = Metric {
            p95: 6.,
            count: 3,
            ..Default::default()
        };
        let req = BTreeMap::new();
        let sample = Reading {
            all: &data,
            requests: &req,
            seconds: 1.,
        };
        assert!(
            !state
                .observe(&rule, 1., None, &sample, &sample, true)
                .stopped
        );
        assert!(
            state
                .observe(&rule, 2., None, &sample, &sample, true)
                .stopped
        );
        assert_eq!(
            state
                .observe(&rule, 2., None, &sample, &sample, false)
                .passed,
            Some(false)
        );
    }
}
