use super::{
    metrics::Metric,
    model::{DataEnd, DataMode, Limit, Model, Spec},
    work::{User, Work},
};
use crate::ui_text::MessageKey as Msg;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    sync::{mpsc, watch},
    task::JoinSet,
    time::{MissedTickBehavior, interval},
};
pub(super) enum Control {
    Pause,
    Resume,
    Stop,
    Abort,
    Target(u32),
}
#[derive(Default, Serialize, Clone)]
pub(super) struct Generator {
    pub cpu: Option<f64>,
    pub memory: u64,
    pub sockets: u32,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StageResult {
    target: u32,
    rps: f64,
    p95: f64,
    error_percent: f64,
    passed: Option<bool>,
    elapsed: f64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Threshold {
    target: u32,
    reason: &'static str,
    last_passed: Option<u32>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    capacity: Vec<StageResult>,
    criteria: Vec<super::criteria::Verdict>,
    id: String,
    elapsed: f64,
    pub(super) phase: &'static str,
    total: Metric,
    interval: Metric,
    requests: BTreeMap<String, Metric>,
    by_request_interval: BTreeMap<String, Metric>,
    active: usize,
    target: u32,
    missed: u64,
    stage: usize,
    warmup: bool,
    limit: Option<Threshold>,
    pub(super) message: Option<String>,
    pub(super) generator: Generator,
    error_samples: super::samples::Errors,
    pub(super) raw_samples: super::samples::Summary,
    #[serde(skip)]
    pub(super) batch: Vec<super::samples::Raw>,
    pub(super) observers: Vec<super::observers::Observation>,
}
struct State {
    capacity: Vec<StageResult>,
    gates: Vec<super::criteria::Window>,
    emitted: f64,
    id: String,
    elapsed: Duration,
    last: Instant,
    last_emit: Instant,
    paused: bool,
    done: Option<&'static str>,
    failed_mock: bool,
    adjustment: f64,
    missed: u64,
    fraction: f64,
    stage: usize,
    target: u32,
    warmup: bool,
    limit: Option<Threshold>,
    passed: Option<u32>,
    seq: u64,
    created: usize,
    data_exhausted: bool,
}
impl State {
    fn new(id: String, warmup: bool) -> Self {
        let now = Instant::now();
        Self {
            id,
            capacity: vec![],
            gates: vec![],
            emitted: 0.,
            elapsed: Duration::ZERO,
            last: now,
            last_emit: now,
            paused: false,
            done: None,
            failed_mock: false,
            adjustment: 0.,
            missed: 0,
            fraction: 0.,
            stage: 0,
            target: 0,
            warmup,
            limit: None,
            passed: None,
            seq: 0,
            created: 0,
            data_exhausted: false,
        }
    }
    fn tick(&mut self, now: Instant) -> f64 {
        let delta = now.saturating_duration_since(self.last);
        self.last = now;
        if self.paused {
            return 0.;
        }
        self.elapsed += delta;
        delta.as_secs_f64()
    }
    fn row(&mut self, user: &User, spec: &Spec) -> Option<Option<usize>> {
        let n = spec.rows.len();
        if n == 0 {
            return Some(None);
        }
        let i = match spec.data_mode {
            DataMode::Unique => user.id % n,
            _ if spec.data_end == DataEnd::Stop && self.seq >= n as u64 => return None,
            DataMode::Sequential => self.seq as usize % n,
            DataMode::Random => rand::random_range(0..n),
        };
        self.seq += 1;
        Some(Some(i))
    }
    fn emit(&mut self, work: &Work, active: usize, phase: &'static str) -> Event {
        let mut stats = work.stats.lock().unwrap();
        self.last_emit = Instant::now();
        let mut e = Event {
            capacity: self.capacity.clone(),
            criteria: vec![],
            id: self.id.clone(),
            elapsed: self.elapsed.as_secs_f64(),
            phase,
            total: stats.all.snapshot(),
            interval: std::mem::take(&mut stats.interval).snapshot(),
            requests: stats.by_request(&work.paths, false),
            by_request_interval: stats.by_request(&work.paths, true),
            active,
            target: self.target,
            missed: self.missed,
            stage: self.stage,
            warmup: self.warmup,
            limit: self.limit.clone(),
            generator: Generator::default(),
            error_samples: stats.samples.errors.clone(),
            raw_samples: super::samples::Summary {
                enabled: work.spec.raw_samples,
                written: 0,
                dropped: stats.samples.dropped,
            },
            batch: std::mem::take(&mut stats.samples.batch),
            observers: vec![],
            message: self
                .failed_mock
                .then(|| Msg::NATIVE_API_LOAD_MOCK.to_string()),
        };
        let active = (e.elapsed - work.spec.warmup_seconds as f64).max(0.);
        let cumulative = super::criteria::Reading {
            all: &e.total,
            requests: &e.requests,
            seconds: active,
        };
        let recent = super::criteria::Reading {
            all: &e.interval,
            requests: &e.by_request_interval,
            seconds: (active - self.emitted).max(0.),
        };
        self.emitted = active;
        self.gates
            .resize_with(work.spec.criteria.len(), Default::default);
        for (gate, rule) in self.gates.iter_mut().zip(&work.spec.criteria) {
            let v = gate.observe(
                rule,
                active,
                work.spec.reference_p95.get(&rule.path).copied(),
                &recent,
                &cumulative,
                phase == "running" && !e.warmup,
            );
            if v.stopped && self.done.is_none() {
                self.done = Some("stopped");
            }
            e.criteria.push(v);
        }
        e
    }
    fn launch(
        &mut self,
        work: &Arc<Work>,
        free: &mut Vec<User>,
        jobs: &mut JoinSet<User>,
        now: Instant,
        delta: f64,
    ) {
        let base = self.stage(work);
        if self.done.is_some() {
            return;
        }
        let target = self.adjusted(base, &work.spec);
        self.target = target.round() as u32;
        let available = (work.spec.max_users as usize).saturating_sub(jobs.len());
        let wanted = match work.spec.model {
            Model::Closed => (self.target as usize).saturating_sub(jobs.len()),
            Model::Open => {
                self.fraction += delta * target;
                let n = self.fraction.floor();
                self.fraction -= n;
                n as usize
            }
        };
        if !self.warmup {
            self.missed += wanted.saturating_sub(available) as u64;
        }
        for slot in 0..wanted.min(available) {
            let user = free.pop().unwrap_or_else(|| {
                let id = self.created;
                self.created += 1;
                User::new(id)
            });
            let Some(row) = self.row(&user, &work.spec) else {
                self.data_exhausted = true;
                self.done = Some("finished");
                break;
            };
            let queued = if work.spec.model == Model::Open && target > 0. {
                Duration::from_secs_f64((self.fraction + (wanted - 1 - slot) as f64) / target)
            } else {
                Duration::ZERO
            };
            let scheduled = now.checked_sub(queued).unwrap_or(now);
            let record = !self.warmup;
            let run = work.clone();
            jobs.spawn(async move { run.iteration(user, row, scheduled, record).await });
        }
    }
    fn adjusted(&self, target: f64, spec: &Spec) -> f64 {
        let cap = match spec.model {
            Model::Open => 20000,
            Model::Closed => spec.max_users,
        };
        (target + self.adjustment).clamp(0., cap as f64)
    }
    fn stage(&mut self, work: &Work) -> f64 {
        let spec = &work.spec;
        let elapsed = self.elapsed.as_secs_f64() - spec.warmup_seconds as f64;
        self.warmup = elapsed < 0.;
        if self.warmup {
            return spec.stages[0].target as f64;
        }
        let (stage, target) = spec.at(elapsed);
        if stage != self.stage {
            let metric = std::mem::take(&mut work.stats.lock().unwrap().stage).snapshot();
            let last_target = self
                .adjusted(spec.stages[self.stage].target as f64, spec)
                .round() as u32;
            if let Some(l) = &spec.limit {
                self.capacity.push(StageResult {
                    target: last_target,
                    rps: metric.count as f64 / spec.stages[self.stage].seconds as f64,
                    p95: metric.p95,
                    error_percent: 100. * metric.errors as f64 / metric.count.max(1) as f64,
                    passed: (metric.count >= l.min_samples).then(|| breach(l, &metric).is_none()),
                    elapsed: self.elapsed.as_secs_f64(),
                });
            }
            if let Some(l) = &spec.limit
                && metric.count >= l.min_samples
            {
                if let Some(reason) = breach(l, &metric) {
                    self.limit = Some(Threshold {
                        target: last_target,
                        reason,
                        last_passed: self.passed,
                    });
                    self.done = Some("finished");
                } else {
                    self.passed = Some(last_target);
                }
            }
            if stage == spec.stages.len() {
                self.done = Some("finished")
            } else {
                self.stage = stage;
            }
        }
        target
    }
}
fn breach(limit: &Limit, metric: &Metric) -> Option<&'static str> {
    if metric.p95 > limit.p95_ms {
        Some("p95")
    } else if metric.errors as f64 * 100. / metric.count.max(1) as f64 > limit.error_percent {
        Some("errorRate")
    } else {
        None
    }
}
pub(super) async fn run(
    work: Arc<Work>,
    id: String,
    mut controls: mpsc::Receiver<Control>,
    mut closed: watch::Receiver<()>,
    events: mpsc::Sender<Event>,
) {
    let mut state = State::new(id, work.spec.warmup_seconds > 0);
    let mut jobs = JoinSet::<User>::new();
    let mut free = Vec::new();
    let mut pulse = interval(Duration::from_millis(5));
    pulse.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        let plan = tokio::select! {
            _=closed.changed()=>{state.failed_mock=true;state.done=Some("failed");break;}
            cmd=controls.recv()=>{
                state.tick(Instant::now());
                match cmd{
                    Some(Control::Pause)=>state.paused=true,
                    Some(Control::Resume)=>state.paused=false,
                    Some(Control::Stop)=>state.done=Some("stopped"),
                    Some(Control::Abort)|None=>{state.done=Some("stopped");break;}
                    Some(Control::Target(n)) if state.done.is_none()=>{
                        let base=state.stage(&work);state.adjustment=n as f64-base;
                    }
                    Some(Control::Target(_))=>()
                }
                false
            }
            Some(job)=jobs.join_next(),if !jobs.is_empty()=>{
                match job{Ok(user)=>free.push(user),Err(_)=>{state.done=Some("failed");break;}}
                work.spec.model==Model::Closed
            }
            _=pulse.tick()=>true
        };
        if plan {
            let now = Instant::now();
            let delta = state.tick(now);
            if !state.paused && state.done.is_none() {
                state.launch(&work, &mut free, &mut jobs, now, delta);
            }
        }
        if state.done.is_some()
            && (!state.data_exhausted || state.done == Some("stopped"))
            && !*work.stopping.borrow()
        {
            work.stopping.send_replace(true);
        }
        if state.done.is_some() && jobs.is_empty() {
            break;
        }
        if state.last_emit.elapsed() >= Duration::from_secs(1) {
            let phase = if state.paused { "paused" } else { "running" };
            if events
                .send(state.emit(&work, jobs.len(), phase))
                .await
                .is_err()
            {
                break;
            }
        }
    }
    jobs.shutdown().await;
    state.tick(Instant::now());
    let phase = state.done.unwrap_or("stopped");
    let _ = events.send(state.emit(&work, 0, phase)).await;
}
