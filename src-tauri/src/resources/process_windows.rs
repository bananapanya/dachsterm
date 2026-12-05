//! The process list and each process's usage on Windows. Toolhelp lists every process with its
//! parent and name without administrator rights; usage is asked only of the app's own processes.
use super::tree::{Entry, Usage};
use std::mem::size_of;
use windows_sys::Win32::{
    Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        },
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX2},
        Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
};

/// Every process with its parent and executable name.
pub fn entries() -> Vec<Entry> {
    let mut entries = Vec::new();
    // SAFETY: the snapshot is checked, the entry's `dwSize` is set as the API requires, and the
    // handle is closed on the only path out.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return entries;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            let name = &entry.szExeFile;
            let end = name.iter().position(|c| *c == 0).unwrap_or(name.len());
            entries.push(Entry {
                pid: entry.th32ProcessID,
                parent: entry.th32ParentProcessID,
                name: String::from_utf16_lossy(&name[..end]),
                owner: None,
            });
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
    }
    entries
}

fn ticks(time: FILETIME) -> u64 {
    (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
}

/// Start time, CPU time and private working set: the memory Task Manager shows for a process.
pub fn usage(pid: u32) -> Option<Usage> {
    // SAFETY: the handle is checked and closed on every path; the out structures are plain data
    // sized as the calls require.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let zero = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let (mut created, mut exited, mut kernel, mut user) = (zero, zero, zero, zero);
        let mut memory: PROCESS_MEMORY_COUNTERS_EX2 = std::mem::zeroed();
        let timed = GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user);
        let measured = K32GetProcessMemoryInfo(
            process,
            (&raw mut memory).cast(),
            size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32,
        );
        CloseHandle(process);
        (timed != 0 && measured != 0).then(|| Usage {
            start: ticks(created),
            // FILETIME counts 100 ns.
            cpu: (ticks(kernel) + ticks(user)) * 100,
            memory: memory.PrivateWorkingSetSize as u64,
        })
    }
}

/// When the process started, in milliseconds since the Unix epoch.
pub fn started_ms(pid: u32) -> Option<i64> {
    const EPOCH_DIFFERENCE_MS: i64 = 11_644_473_600_000;
    usage(pid).map(|u| (u.start / 10_000) as i64 - EPOCH_DIFFERENCE_MS)
}

pub fn is_webview(name: &str) -> bool {
    name.eq_ignore_ascii_case("msedgewebview2.exe")
}
