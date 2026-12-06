//! Windows: the performance counters Task Manager reads. `GPU Engine` has an instance per process
//! and engine (`pid_1234_luid_..._phys_0_eng_0_engtype_3D`) whose utilization is a rate, so the
//! first collection only primes it; `GPU Process Memory` has one per process and adapter. Neither
//! needs administrator rights. A system without them (no WDDM driver) reads no GPU.
use super::{ProcessGpu, Reading};
use std::collections::HashMap;
use windows_sys::Win32::System::Performance::{
    PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT, PDH_FMT_COUNTERVALUE_ITEM_W,
    PDH_FMT_DOUBLE, PDH_FMT_LARGE, PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA, PdhAddEnglishCounterW,
    PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
};

/// Utilization over 100 is kept: a process on several engines of one kind adds up past it.
const PDH_FMT_NOCAP100: PDH_FMT = 0x0000_8000;

struct Query {
    query: PDH_HQUERY,
    engines: PDH_HCOUNTER,
    dedicated: PDH_HCOUNTER,
    shared: PDH_HCOUNTER,
    primed: bool,
}

#[derive(Default)]
pub struct Reader {
    query: Option<Query>,
    /// The counters could not be opened; they are not asked again.
    missing: bool,
}

// SAFETY: the query handle is only used behind the sampler's lock, one thread at a time; PDH
// handles are not tied to the thread that opened them.
unsafe impl Send for Reader {}

impl Drop for Reader {
    fn drop(&mut self) {
        if let Some(query) = self.query.take() {
            // SAFETY: the handle came from `PdhOpenQueryW` and is closed once.
            unsafe { PdhCloseQuery(query.query) };
        }
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn open() -> Option<Query> {
    // SAFETY: out pointers are locals; the query is closed on the failing path.
    unsafe {
        let mut query: PDH_HQUERY = std::ptr::null_mut();
        if PdhOpenQueryW(std::ptr::null(), 0, &mut query) != 0 {
            return None;
        }
        let add = |path: &str| {
            let mut counter: PDH_HCOUNTER = std::ptr::null_mut();
            let path = wide(path);
            (PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) == 0).then_some(counter)
        };
        let counters = (
            add(r"\GPU Engine(*)\Utilization Percentage"),
            add(r"\GPU Process Memory(*)\Dedicated Usage"),
            add(r"\GPU Process Memory(*)\Shared Usage"),
        );
        match counters {
            (Some(engines), Some(dedicated), Some(shared)) => Some(Query {
                query,
                engines,
                dedicated,
                shared,
                primed: false,
            }),
            _ => {
                PdhCloseQuery(query);
                None
            }
        }
    }
}

/// Every instance of a wildcard counter with its value, as a double or a whole number.
fn values(counter: PDH_HCOUNTER, format: PDH_FMT) -> Vec<(String, f64)> {
    // SAFETY: the buffer is sized by the first call and 8-byte aligned for the items it holds;
    // the item count and name pointers come from the second call, which fills that buffer.
    unsafe {
        let (mut size, mut count) = (0u32, 0u32);
        let first = PdhGetFormattedCounterArrayW(
            counter,
            format,
            &mut size,
            &mut count,
            std::ptr::null_mut(),
        );
        if first != PDH_MORE_DATA || size == 0 {
            return Vec::new();
        }
        let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
        let items = buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
        if PdhGetFormattedCounterArrayW(counter, format, &mut size, &mut count, items) != 0 {
            return Vec::new();
        }
        std::slice::from_raw_parts(items, count as usize)
            .iter()
            .filter(|item| {
                matches!(
                    item.FmtValue.CStatus,
                    PDH_CSTATUS_VALID_DATA | PDH_CSTATUS_NEW_DATA
                )
            })
            .map(|item| {
                let name = item.szName;
                let mut len = 0;
                while *name.add(len) != 0 {
                    len += 1;
                }
                let name = String::from_utf16_lossy(std::slice::from_raw_parts(name, len));
                let value = if format & PDH_FMT_LARGE != 0 {
                    item.FmtValue.Anonymous.largeValue as f64
                } else {
                    item.FmtValue.Anonymous.doubleValue
                };
                (name, value)
            })
            .collect()
    }
}

/// `pid_1234_<rest>`: the process and the rest of the name, which names the engine or adapter.
fn instance(name: &str) -> Option<(u32, &str)> {
    let rest = name.strip_prefix("pid_")?;
    let (pid, rest) = rest.split_once('_')?;
    Some((pid.parse().ok()?, rest))
}

impl Reader {
    pub fn read(&mut self) -> Option<Reading> {
        if self.missing {
            return None;
        }
        if self.query.is_none() {
            self.query = open();
            if self.query.is_none() {
                self.missing = true;
                return None;
            }
        }
        let query = self.query.as_mut()?;
        // SAFETY: the query handle is open while `self.query` holds it.
        if unsafe { PdhCollectQueryData(query.query) } != 0 {
            return None;
        }
        let mut processes: HashMap<u32, ProcessGpu> = HashMap::new();
        for counter in [query.dedicated, query.shared] {
            for (name, bytes) in values(counter, PDH_FMT_LARGE) {
                if let Some((pid, _)) = instance(&name) {
                    let process = processes.entry(pid).or_default();
                    *process.memory.get_or_insert(0) += bytes.max(0.0) as u64;
                }
            }
        }
        let busy_known = query.primed;
        if busy_known {
            for (name, share) in values(query.engines, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100) {
                if let Some((pid, engine)) = instance(&name)
                    && share > 0.0
                {
                    let process = processes.entry(pid).or_default();
                    process.engines.push((engine.to_owned(), share));
                }
            }
        }
        query.primed = true;
        Some(Reading {
            busy_known,
            processes,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_the_process_from_the_engine() {
        assert_eq!(
            instance("pid_1234_luid_0x00000000_0x0000D1D5_phys_0_eng_3_engtype_3D"),
            Some((1234, "luid_0x00000000_0x0000D1D5_phys_0_eng_3_engtype_3D"))
        );
        assert_eq!(
            instance("pid_7_luid_0x0_0x1_phys_0"),
            Some((7, "luid_0x0_0x1_phys_0"))
        );
        assert_eq!(instance("_Total"), None);
        assert_eq!(instance("pid_x_luid"), None);
    }

    #[test]
    fn reads_the_counters_twice_without_failing() {
        let mut reader = Reader::default();
        // A machine without a GPU driver has no counters; one with them primes, then reads.
        if let Some(first) = reader.read() {
            assert!(!first.busy_known);
            let second = reader.read().expect("second reading");
            assert!(second.busy_known);
        }
    }
}
