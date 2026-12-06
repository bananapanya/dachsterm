//! The GPU the app's processes use. Windows has per-process GPU engine counters; macOS keeps each
//! process's accumulated GPU time on the accelerator's user clients. A GPU has several engines
//! (3D, copy, video), so a group of processes uses each engine for the sum of their shares, and
//! the group's GPU use is that of its busiest engine, as Task Manager counts it.
use std::collections::HashMap;

#[cfg(target_os = "macos")]
#[path = "gpu_macos.rs"]
mod platform;
#[cfg(windows)]
#[path = "gpu_windows.rs"]
mod platform;
/// Neither shipped platform: no GPU is read.
#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    #[derive(Default)]
    pub struct Reader;
    impl Reader {
        pub fn read(&mut self) -> Option<super::Reading> {
            None
        }
    }
}
pub use platform::Reader;

/// One process's GPU use since the last reading.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ProcessGpu {
    /// Percent busy per engine, by an engine name stable between readings.
    pub engines: Vec<(String, f64)>,
    /// GPU memory the process holds, where the system tells it (dedicated and shared).
    pub memory: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reading {
    /// The engines' shares are known: the first reading has only the memory.
    pub busy_known: bool,
    pub processes: HashMap<u32, ProcessGpu>,
}

/// A group of processes' GPU: the busiest engine's summed share, capped at 100, and their memory.
pub fn group(reading: &Reading, pids: impl IntoIterator<Item = u32>) -> (Option<f64>, Option<u64>) {
    let mut engines: HashMap<&str, f64> = HashMap::new();
    let mut memory: Option<u64> = None;
    for pid in pids {
        let Some(process) = reading.processes.get(&pid) else {
            continue;
        };
        for (engine, share) in &process.engines {
            *engines.entry(engine).or_default() += share;
        }
        if let Some(bytes) = process.memory {
            *memory.get_or_insert(0) += bytes;
        }
    }
    let busy = reading
        .busy_known
        .then(|| engines.values().copied().fold(0.0, f64::max).min(100.0));
    (busy, memory)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(engines: &[(&str, f64)], memory: Option<u64>) -> ProcessGpu {
        ProcessGpu {
            engines: engines.iter().map(|(e, s)| ((*e).into(), *s)).collect(),
            memory,
        }
    }

    #[test]
    fn a_group_uses_its_busiest_engine() {
        let reading = Reading {
            busy_known: true,
            processes: HashMap::from([
                (1, process(&[("3d", 20.0), ("copy", 5.0)], Some(100))),
                (2, process(&[("3d", 15.0), ("video", 30.0)], Some(50))),
                (3, process(&[("3d", 90.0)], None)),
            ]),
        };
        assert_eq!(group(&reading, [1, 2]), (Some(35.0), Some(150)));
        assert_eq!(group(&reading, [3]), (Some(90.0), None));
        assert_eq!(group(&reading, [1, 3]).0, Some(100.0));
        assert_eq!(group(&reading, [9]), (Some(0.0), None));
    }

    #[test]
    fn the_first_reading_has_memory_but_no_busy_share() {
        let reading = Reading {
            busy_known: false,
            processes: HashMap::from([(1, process(&[], Some(64)))]),
        };
        assert_eq!(group(&reading, [1]), (None, Some(64)));
    }
}
