//! What process trees other than the app's use: an agent session's process and what it started
//! (AM). This PC's processes are read as the app's are; a WSL distribution's or a server's come
//! from the `/proc` lines the monitor's script printed.
use super::tree::{self, Entry, Usage};
use super::{CpuTimes, Share, aggregate};
use agent_monitor::processes::ProcStats;
use std::collections::HashMap;
use std::time::Instant;

/// One machine's trees between readings, for the CPU used in between.
#[derive(Default)]
pub struct TreeSampler {
    previous: Option<(Instant, CpuTimes)>,
}

impl TreeSampler {
    /// Each root's tree, in the order of `roots`; None where the root is not running.
    fn sample(
        &mut self,
        entries: &[Entry],
        mut usage: impl FnMut(u32) -> Option<Usage>,
        roots: &[u32],
        cores: usize,
    ) -> Vec<Option<Share>> {
        let now = Instant::now();
        let before = self
            .previous
            .as_ref()
            .map(|(at, cpu)| (cpu, now.duration_since(*at)));
        let mut cpu = CpuTimes::new();
        let shares = roots
            .iter()
            .map(|root| {
                let members = tree::members(entries, *root, &[], |_| false, &mut usage);
                if members.is_empty() {
                    return None;
                }
                for member in &members {
                    cpu.insert(member.pid, (member.usage.start, member.usage.cpu));
                }
                Some(aggregate(&members, before, cores, 0).0)
            })
            .collect();
        self.previous = Some((now, cpu));
        shares
    }

    /// Trees of this PC's processes, from its process list ([`super::processes`]).
    pub fn local(&mut self, entries: &[Entry], roots: &[u32]) -> Vec<Option<Share>> {
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
        self.sample(entries, super::process::usage, roots, cores)
    }

    /// Trees of the processes a machine's script listed.
    pub fn listed(&mut self, stats: &ProcStats, roots: &[u32]) -> Vec<Option<Share>> {
        let (entries, usage) = from_stats(stats);
        self.sample(
            &entries,
            |pid| usage.get(&pid).copied(),
            roots,
            stats.processors,
        )
    }
}

fn from_stats(stats: &ProcStats) -> (Vec<Entry>, HashMap<u32, Usage>) {
    let nanos = |ticks: u64| {
        (u128::from(ticks) * 1_000_000_000 / u128::from(stats.ticks_per_second)) as u64
    };
    let entries = stats
        .processes
        .iter()
        .map(|p| Entry {
            pid: p.pid,
            parent: p.parent,
            name: String::new(),
            owner: None,
        })
        .collect();
    let usage = stats
        .processes
        .iter()
        .map(|p| {
            let used = Usage {
                start: p.start,
                cpu: nanos(p.cpu),
                memory: p.resident.saturating_mul(stats.page_size),
            };
            (p.pid, used)
        })
        .collect();
    (entries, usage)
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_monitor::processes::ProcStat;

    fn stats(cpu: [u64; 3]) -> ProcStats {
        let process = |pid, parent, cpu| ProcStat {
            pid,
            parent,
            start: pid as u64,
            cpu,
            resident: 10,
        };
        ProcStats {
            ticks_per_second: 100,
            page_size: 4096,
            processors: 2,
            processes: vec![
                process(10, 1, cpu[0]),
                process(11, 10, cpu[1]),
                process(20, 1, cpu[2]),
            ],
        }
    }

    #[test]
    fn a_listed_tree_adds_its_children() {
        let mut sampler = TreeSampler::default();
        let first = sampler.listed(&stats([100, 50, 0]), &[10, 20, 30]);
        let tree = first[0].expect("root 10");
        assert_eq!(tree.cpu, None);
        assert_eq!(tree.memory, 2 * 10 * 4096);
        assert_eq!(tree.processes, 2);
        assert_eq!(first[1].expect("root 20").processes, 1);
        assert!(first[2].is_none());
        let second = sampler.listed(&stats([150, 50, 0]), &[10]);
        // 50 ticks = 0.5 s of CPU, against however long the test took on two processors.
        assert!(second[0].expect("root 10").cpu.expect("second reading") > 0.0);
    }

    #[test]
    fn reads_this_process_as_a_local_tree() {
        let mut sampler = TreeSampler::default();
        let found = sampler.local(&super::super::processes(), &[std::process::id()]);
        if cfg!(any(windows, target_os = "macos")) {
            assert!(found[0].expect("own tree").memory > 0);
        }
    }
}
