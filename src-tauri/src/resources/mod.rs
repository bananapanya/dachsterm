//! The app's own resource use (RM): CPU and memory of its processes split into the app, its web
//! view, each local tab's shell and the rest, the GPU they use, and the bytes its connections move.
//! Samples are taken on request and kept briefly, so several windows asking at once share one
//! reading.
mod gpu;
#[cfg(target_os = "macos")]
mod process_macos;
#[cfg(windows)]
pub(crate) mod process_windows;
pub mod traffic;
mod tree;
mod trees;

#[cfg(target_os = "macos")]
use process_macos as process;
#[cfg(windows)]
use process_windows as process;
/// Neither shipped platform: nothing to read, so the view shows no processes.
#[cfg(not(any(windows, target_os = "macos")))]
mod process {
    use super::tree::{Entry, Usage};
    pub fn entries() -> Vec<Entry> {
        Vec::new()
    }
    pub fn usage(_: u32) -> Option<Usage> {
        None
    }
    pub fn is_webview(_: &str) -> bool {
        false
    }
    pub fn started_ms(_: u32) -> Option<i64> {
        None
    }
}
/// The process list and start times, also used to find which local tab an agent runs in (AW.2).
pub(crate) use process::{entries as processes, started_ms};
pub(crate) use tree::Entry as Process;
pub(crate) use trees::TreeSampler;

use crate::ui_text::MessageKey as Msg;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use traffic::Totals;
use tree::{Member, Part};

/// A reading this recent is answered again instead of measuring anew.
const REUSE: Duration = Duration::from_millis(900);

#[derive(Serialize, Clone, Copy, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    /// Percent of the whole machine's CPU since the last reading; none on the first.
    pub cpu: Option<f64>,
    pub memory: u64,
    pub processes: u32,
    /// Percent of the GPU's busiest engine since the last reading; none where the GPU is not read
    /// and on the first reading.
    pub gpu: Option<f64>,
    /// GPU memory, where the system tells it per process.
    pub gpu_memory: Option<u64>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Parts {
    pub app: Share,
    pub webview: Share,
    pub shells: Share,
    pub other: Share,
}

#[derive(Serialize, Clone, Copy, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Network {
    pub received: u64,
    pub sent: u64,
    /// Bytes per second since the last reading; none on the first.
    pub received_rate: Option<f64>,
    pub sent_rate: Option<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Tab {
    /// The connection ID the tab's terminal uses.
    pub id: String,
    pub name: String,
    /// `local`, or the saved session's protocol.
    pub kind: String,
    /// A local tab's shell and what it started.
    pub usage: Option<Share>,
    /// A connection whose bytes are counted.
    pub network: Option<Network>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Milliseconds since the Unix epoch.
    pub at: u64,
    pub total: Share,
    pub parts: Parts,
    pub network: Network,
    pub tabs: Vec<Tab>,
}

/// What the app has open, read from its state before measuring.
pub struct Open {
    /// A local tab's ID, name and shell process.
    pub shells: Vec<(String, String, u32)>,
    /// A connection's ID, session name and protocol.
    pub connections: Vec<(String, String, String)>,
}

/// Process ID to its start and CPU time, to tell a reused ID from the same process.
pub(crate) type CpuTimes = HashMap<u32, (u64, u64)>;

struct Previous {
    at: Instant,
    report: Report,
    cpu: CpuTimes,
    traffic: HashMap<String, Totals>,
    total: Totals,
}

#[derive(Default)]
struct State {
    previous: Option<Previous>,
    gpu: gpu::Reader,
}

#[derive(Clone, Default)]
pub struct Sampler(Arc<Mutex<State>>);

/// The interval's CPU, as a percent of all of the machine's cores.
fn cpu_percent(used_ns: u64, elapsed: Duration, cores: usize) -> f64 {
    let available = elapsed.as_nanos() as f64 * cores.max(1) as f64;
    if available <= 0.0 {
        0.0
    } else {
        used_ns as f64 / available * 100.0
    }
}

/// Totals for the whole app, each part and each local shell. A process with no earlier reading
/// counts no CPU yet; no earlier reading at all leaves CPU unknown.
fn aggregate(
    members: &[Member],
    previous: Option<(&CpuTimes, Duration)>,
    cores: usize,
    shells: usize,
) -> (Share, Parts, Vec<Share>) {
    let known = previous.is_some();
    let start = Share {
        cpu: known.then_some(0.0),
        ..Share::default()
    };
    let (mut total, mut per_shell) = (start, vec![start; shells]);
    let mut parts = Parts {
        app: start,
        webview: start,
        shells: start,
        other: start,
    };
    for member in members {
        let cpu = previous.map(|(cpu, elapsed)| {
            let used = match cpu.get(&member.pid) {
                Some((started, before)) if *started == member.usage.start => {
                    member.usage.cpu.saturating_sub(*before)
                }
                _ => 0,
            };
            cpu_percent(used, elapsed, cores)
        });
        let add = |share: &mut Share| {
            share.cpu = share.cpu.zip(cpu).map(|(a, b)| a + b);
            share.memory += member.usage.memory;
            share.processes += 1;
        };
        add(&mut total);
        match member.part {
            Part::App => add(&mut parts.app),
            Part::WebView => add(&mut parts.webview),
            Part::Other => add(&mut parts.other),
            Part::Shell(index) => {
                add(&mut parts.shells);
                if let Some(share) = per_shell.get_mut(index) {
                    add(share);
                }
            }
        }
    }
    (total, parts, per_shell)
}

/// Sets each share's GPU from the reading: the whole app, each part and each local shell.
fn add_gpu(
    reading: &gpu::Reading,
    members: &[Member],
    total: &mut Share,
    parts: &mut Parts,
    shells: &mut [Share],
) {
    let set = |share: &mut Share, keep: &dyn Fn(Part) -> bool| {
        let pids = members.iter().filter(|m| keep(m.part)).map(|m| m.pid);
        (share.gpu, share.gpu_memory) = gpu::group(reading, pids);
    };
    set(total, &|_| true);
    set(&mut parts.app, &|p| p == Part::App);
    set(&mut parts.webview, &|p| p == Part::WebView);
    set(&mut parts.shells, &|p| matches!(p, Part::Shell(_)));
    set(&mut parts.other, &|p| p == Part::Other);
    for (index, share) in shells.iter_mut().enumerate() {
        set(share, &|p| p == Part::Shell(index));
    }
}

fn network(now: Totals, before: Option<(Totals, Duration)>) -> Network {
    let rate = |now: u64, then: u64, elapsed: Duration| {
        now.saturating_sub(then) as f64 / elapsed.as_secs_f64().max(0.001)
    };
    Network {
        received: now.received,
        sent: now.sent,
        received_rate: before.map(|(b, e)| rate(now.received, b.received, e)),
        sent_rate: before.map(|(b, e)| rate(now.sent, b.sent, e)),
    }
}

impl Sampler {
    pub fn sample(&self, open: Open) -> Report {
        // Held while measuring, so a second caller waits and is given this reading.
        let mut state = self.0.lock().unwrap();
        let State { previous, gpu } = &mut *state;
        if let Some(p) = previous.as_ref().filter(|p| p.at.elapsed() < REUSE) {
            return p.report.clone();
        }
        let now = Instant::now();
        let pids: Vec<u32> = open.shells.iter().map(|(_, _, pid)| *pid).collect();
        let entries = process::entries();
        let members = tree::members(
            &entries,
            std::process::id(),
            &pids,
            process::is_webview,
            process::usage,
        );
        let elapsed = previous.as_ref().map(|p| now.duration_since(p.at));
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
        let (mut total, mut parts, mut per_shell) = aggregate(
            &members,
            previous.as_ref().zip(elapsed).map(|(p, e)| (&p.cpu, e)),
            cores,
            pids.len(),
        );
        if let Some(reading) = gpu.read() {
            add_gpu(&reading, &members, &mut total, &mut parts, &mut per_shell);
        }
        let traffic = traffic::connections();
        let all = traffic::total();
        let mut tabs: Vec<Tab> = open
            .shells
            .into_iter()
            .zip(per_shell)
            .map(|((id, name, _), share)| Tab {
                id,
                name,
                kind: "local".into(),
                usage: Some(share),
                network: None,
            })
            .collect();
        tabs.extend(open.connections.into_iter().map(|(id, name, kind)| {
            let before = previous.as_ref().zip(elapsed).map(|(p, e)| {
                let then = p.traffic.get(&id).copied().unwrap_or_default();
                (then, e)
            });
            let network = traffic.get(&id).map(|t| network(*t, before));
            Tab {
                id,
                name,
                kind,
                usage: None,
                network,
            }
        }));
        let report = Report {
            at: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_millis() as u64),
            total,
            parts,
            network: network(
                all,
                previous.as_ref().zip(elapsed).map(|(p, e)| (p.total, e)),
            ),
            tabs,
        };
        *previous = Some(Previous {
            at: now,
            report: report.clone(),
            cpu: members
                .iter()
                .map(|m| (m.pid, (m.usage.start, m.usage.cpu)))
                .collect(),
            traffic,
            total: all,
        });
        report
    }
}

#[tauri::command]
pub async fn app_resources(
    state: tauri::State<'_, crate::AppState>,
    sampler: tauri::State<'_, Sampler>,
) -> crate::storage::Result<Report> {
    let open = Open {
        shells: state.locals.shells(),
        connections: state.connections.profiles(),
    };
    let sampler = sampler.inner().clone();
    tauri::async_runtime::spawn_blocking(move || sampler.sample(open))
        .await
        .map_err(|_| Msg::NATIVE_RESOURCES_FAILED_TO_READ_USAGE.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tree::Usage;

    fn member(pid: u32, part: Part, cpu: u64, memory: u64) -> Member {
        Member {
            pid,
            usage: Usage {
                start: 1,
                cpu,
                memory,
            },
            part,
        }
    }

    #[test]
    fn adds_each_process_to_its_part_and_shell() {
        let members = [
            member(1, Part::App, 3_000, 100),
            member(2, Part::WebView, 5_000, 200),
            member(3, Part::Shell(1), 2_000, 30),
            member(4, Part::Shell(1), 1_000, 10),
            member(5, Part::Other, 0, 5),
            // Started since the last reading: counted, but with no CPU yet.
            member(6, Part::Shell(0), 9_000, 7),
        ];
        let before = HashMap::from([
            (1, (1, 1_000)),
            (2, (1, 1_000)),
            (3, (1, 1_000)),
            (4, (1, 0)),
        ]);
        // 1 µs on 2 cores: 2 000 ns available.
        let (total, parts, shells) =
            aggregate(&members, Some((&before, Duration::from_micros(1))), 2, 2);
        assert_eq!(total.memory, 352);
        assert_eq!(total.processes, 6);
        assert_eq!(total.cpu, Some(400.0));
        assert_eq!(parts.app.cpu, Some(100.0));
        assert_eq!(parts.webview.cpu, Some(200.0));
        assert_eq!(parts.shells.processes, 3);
        assert_eq!(
            shells,
            [
                Share {
                    cpu: Some(0.0),
                    memory: 7,
                    processes: 1,
                    ..Share::default()
                },
                Share {
                    cpu: Some(100.0),
                    memory: 40,
                    processes: 2,
                    ..Share::default()
                },
            ]
        );
    }

    #[test]
    fn a_reused_process_id_counts_no_cpu() {
        let members = [member(1, Part::App, 5_000, 1)];
        let before = HashMap::from([(1, (0, 1_000))]);
        let (total, ..) = aggregate(&members, Some((&before, Duration::from_micros(1))), 1, 0);
        assert_eq!(total.cpu, Some(0.0));
    }

    #[test]
    fn the_first_reading_has_no_cpu_or_rates() {
        let (total, ..) = aggregate(&[member(1, Part::App, 5_000, 1)], None, 4, 0);
        assert_eq!(total.cpu, None);
        assert_eq!(total.memory, 1);
        let now = Totals {
            received: 10,
            sent: 4,
        };
        assert_eq!(network(now, None).received_rate, None);
        let later = network(now, Some((Totals::default(), Duration::from_secs(2))));
        assert_eq!(later.received_rate, Some(5.0));
        assert_eq!(later.sent_rate, Some(2.0));
    }

    #[test]
    fn reads_the_test_process_itself() {
        let sampler = Sampler::default();
        let open = || Open {
            shells: Vec::new(),
            connections: Vec::new(),
        };
        let first = sampler.sample(open());
        if cfg!(any(windows, target_os = "macos")) {
            assert!(first.total.memory > 0);
            assert_eq!(first.parts.app.processes, 1);
        }
        assert!(first.total.cpu.is_none());
    }
}
