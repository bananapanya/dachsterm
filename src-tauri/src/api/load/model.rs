use super::{INVALID, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
pub type Row = BTreeMap<String, String>;
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Model {
    Closed,
    Open,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Stage {
    pub seconds: u64,
    pub target: u32,
    #[serde(default)]
    pub ramp: bool,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Scenario {
    pub name: String,
    pub weight: u32,
    pub requests: Vec<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    pub p95_ms: f64,
    pub error_percent: f64,
    pub min_samples: u64,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    #[serde(default = "one")]
    pub format: u8,
    #[serde(default = "smoke")]
    pub template: String,
    #[serde(default)]
    pub monitors: Vec<Monitor>,
    pub mock: String,
    pub model: Model,
    pub stages: Vec<Stage>,
    pub scenarios: Vec<Scenario>,
    pub max_users: u32,
    #[serde(default)]
    pub criteria: Vec<super::criteria::Rule>,
    #[serde(skip)]
    pub reference_p95: BTreeMap<String, f64>,
    #[serde(skip_deserializing)]
    pub reference_run: Option<String>,
    #[serde(default)]
    pub warmup_seconds: u64,
    #[serde(default)]
    pub limit: Option<Limit>,
    #[serde(default)]
    pub think_ms: u64,
    #[serde(default)]
    pub think_mode: ThinkMode,
    #[serde(default)]
    pub think_overrides: BTreeMap<String, ThinkTime>,
    #[serde(default)]
    pub max_think_ms: u64,
    #[serde(default)]
    pub pacing_ms: u64,
    #[serde(default = "timeout")]
    pub timeout_ms: u64,
    #[serde(default)]
    pub environment: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub data_file: String,
    #[serde(default, skip_serializing)]
    pub rows: Vec<Row>,
    #[serde(default)]
    pub raw_samples: bool,
    #[serde(default)]
    pub data_mode: DataMode,
    #[serde(default)]
    pub data_end: DataEnd,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Monitor {
    pub profile_id: String,
    #[serde(default)]
    pub namespace: Option<String>,
}
fn one() -> u8 {
    1
}
fn smoke() -> String {
    "smoke".into()
}
fn timeout() -> u64 {
    30000
}
#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DataMode {
    Unique,
    #[default]
    Sequential,
    Random,
}
#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DataEnd {
    Stop,
    #[default]
    Wrap,
}
#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThinkMode {
    None,
    Fixed,
    #[default]
    Uniform,
    Normal,
}
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThinkTime {
    pub mode: ThinkMode,
    pub value: u64,
    #[serde(default)]
    pub spread: u64,
}
impl ThinkTime {
    fn millis(self) -> u64 {
        match self.mode {
            ThinkMode::None => 0,
            ThinkMode::Fixed => self.value,
            ThinkMode::Uniform => rand::random_range(self.value..=self.value.max(self.spread)),
            ThinkMode::Normal => {
                // Box–Muller, with an open lower bound for the logarithm.
                let radius = (-2. * (1. - rand::random::<f64>()).ln()).sqrt();
                let angle = std::f64::consts::TAU * rand::random::<f64>();
                (self.value as f64 + self.spread as f64 * radius * angle.cos())
                    .round()
                    .clamp(0., 600000.) as u64
            }
        }
    }
}
impl Spec {
    pub(super) fn think(&self, path: &str) -> u64 {
        self.think_overrides
            .get(path)
            .copied()
            .unwrap_or(ThinkTime {
                mode: self.think_mode,
                value: self.think_ms,
                spread: self.max_think_ms,
            })
            .millis()
    }
    pub fn validate(&self) -> Result<()> {
        if self.data_file.len() > 255
            || self.data_file.contains(['/', '\\'])
            || (!self.data_file.is_empty() && self.rows.is_empty())
            || self.think_overrides.len() > 128
            || self
                .think_overrides
                .iter()
                .any(|(p, t)| p.len() > 4096 || t.value > 600000 || t.spread > 600000)
            || self.criteria.len() > 64
            || self.criteria.iter().any(|r| !r.valid())
            || self.format != 1
            || !matches!(
                self.template.as_str(),
                "smoke" | "load" | "stress" | "spike" | "soak" | "limit"
            )
            || self.monitors.len() > 32
            || self.monitors.iter().any(|m| {
                m.profile_id.len() > 128 || m.namespace.as_ref().is_some_and(|s| s.len() > 256)
            })
            || self.mock.is_empty()
            || self.stages.is_empty()
            || self.stages.len() > 128
            || self.scenarios.is_empty()
            || self.scenarios.len() > 128
            || self.max_users == 0
            || self.max_users > 5000
            || self.warmup_seconds > 86400
            || !(1..=600_000).contains(&self.timeout_ms)
            || self.think_ms > 600_000
            || self.max_think_ms > 600_000
            || self.pacing_ms > 600_000
            || self.stages.iter().any(|s| {
                s.seconds == 0
                    || s.seconds > 86400
                    || s.target
                        > if self.model == Model::Closed {
                            self.max_users
                        } else {
                            20_000
                        }
            })
            || self.stages.iter().map(|s| s.seconds).sum::<u64>() > 86400
            || self.scenarios.iter().any(|s| {
                s.weight == 0 || s.weight > 10000 || s.requests.is_empty() || s.requests.len() > 128
            })
            || self.rows.len() > 10000
            || self.rows.iter().any(|r| r.len() > 256)
            || self
                .rows
                .iter()
                .flatten()
                .map(|(k, v)| k.len() + v.len())
                .sum::<usize>()
                > 16 * 1024 * 1024
            || self
                .rows
                .iter()
                .flat_map(|r| r.keys())
                .any(|k| crate::api::env::valid_key(k).is_err())
            || !self.rows.is_empty()
                && self.data_mode == DataMode::Unique
                && self.rows.len() < self.max_users as usize
            || self.limit.as_ref().is_some_and(|l| {
                !l.p95_ms.is_finite()
                    || l.p95_ms <= 0.
                    || !(0.0..=100.0).contains(&l.error_percent)
                    || l.min_samples == 0
            })
        {
            return Err(INVALID.into());
        }
        Ok(())
    }
    pub fn at(&self, elapsed: f64) -> (usize, f64) {
        let mut start = 0.;
        let mut previous = 0.;
        for (index, stage) in self.stages.iter().enumerate() {
            let end = start + stage.seconds as f64;
            if elapsed < end {
                return (
                    index,
                    if stage.ramp {
                        previous
                            + (stage.target as f64 - previous) * (elapsed - start)
                                / stage.seconds as f64
                    } else {
                        stage.target as f64
                    },
                );
            }
            start = end;
            previous = stage.target as f64;
        }
        (self.stages.len(), 0.)
    }
}
