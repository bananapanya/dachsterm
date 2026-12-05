//! The process list and each process's usage on macOS, from libproc. WebKit's processes are
//! started by launchd, not by the app, so their parent is not the app: the system's record of the
//! process responsible for them is what ties them to it.
use super::tree::{Entry, Usage};
use std::ffi::{c_int, c_void};
use std::mem::size_of;
use std::sync::LazyLock;

const WEBKIT: &str = "com.apple.WebKit";

pub fn is_webview(name: &str) -> bool {
    name.starts_with(WEBKIT)
}

/// `responsibility_get_pid_responsible_for_pid` is not in the public headers, so it is looked up
/// at run time; without it WebKit's processes are left out rather than the app failing to start.
type Responsible = unsafe extern "C" fn(c_int) -> c_int;
static RESPONSIBLE: LazyLock<Option<Responsible>> = LazyLock::new(|| {
    const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;
    // SAFETY: the name is a NUL-terminated literal; a found symbol has the signature the system
    // library has exported it with since macOS 10.14.
    unsafe {
        let found = libc::dlsym(
            RTLD_DEFAULT,
            c"responsibility_get_pid_responsible_for_pid".as_ptr(),
        );
        (!found.is_null()).then(|| std::mem::transmute::<*mut c_void, Responsible>(found))
    }
});

#[repr(C)]
struct Timebase {
    numer: u32,
    denom: u32,
}
unsafe extern "C" {
    fn mach_timebase_info(info: *mut Timebase) -> c_int;
}
/// CPU times come in Mach time units, which are not nanoseconds on Apple silicon.
static TIMEBASE: LazyLock<(u64, u64)> = LazyLock::new(|| {
    let mut base = Timebase { numer: 1, denom: 1 };
    // SAFETY: the out structure is the one the call fills.
    let ok = unsafe { mach_timebase_info(&mut base) } == 0 && base.denom != 0;
    if ok {
        (u64::from(base.numer), u64::from(base.denom))
    } else {
        (1, 1)
    }
});

fn name(info: &libc::proc_bsdinfo) -> String {
    let field = if info.pbi_name[0] != 0 {
        &info.pbi_name[..]
    } else {
        &info.pbi_comm[..]
    };
    let bytes: Vec<u8> = field
        .iter()
        .take_while(|c| **c != 0)
        .map(|c| *c as u8)
        .collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Every process of this user with its parent and name.
pub fn entries() -> Vec<Entry> {
    // SAFETY: the buffer is sized from the count the first call returns, with room for processes
    // started in between; `proc_pidinfo` writes at most the size it is given.
    unsafe {
        let count = libc::proc_listallpids(std::ptr::null_mut(), 0);
        if count <= 0 {
            return Vec::new();
        }
        let mut pids = vec![0 as c_int; count as usize + 64];
        let bytes = (pids.len() * size_of::<c_int>()) as c_int;
        let listed = libc::proc_listallpids(pids.as_mut_ptr().cast(), bytes);
        if listed <= 0 {
            return Vec::new();
        }
        pids.truncate(listed as usize);
        let responsible = *RESPONSIBLE;
        pids.into_iter()
            .filter(|pid| *pid > 0)
            .filter_map(|pid| {
                let mut info: libc::proc_bsdinfo = std::mem::zeroed();
                let size = size_of::<libc::proc_bsdinfo>() as c_int;
                let read = libc::proc_pidinfo(
                    pid,
                    libc::PROC_PIDTBSDINFO,
                    0,
                    (&raw mut info).cast(),
                    size,
                );
                if read != size {
                    return None;
                }
                let name = name(&info);
                // Only WebKit's processes are asked: everything else the app starts is its child.
                let owner = match responsible {
                    Some(lookup) if is_webview(&name) => {
                        Some(lookup(pid)).filter(|o| *o > 0).map(|o| o as u32)
                    }
                    _ => None,
                };
                Some(Entry {
                    pid: pid as u32,
                    parent: info.pbi_ppid,
                    name,
                    owner,
                })
            })
            .collect()
    }
}

/// When the process started, in milliseconds since the Unix epoch. `usage` has only Mach time.
pub fn started_ms(pid: u32) -> Option<i64> {
    // SAFETY: `proc_pidinfo` writes at most the size it is given into the local record.
    unsafe {
        let mut info: libc::proc_bsdinfo = std::mem::zeroed();
        let size = size_of::<libc::proc_bsdinfo>() as c_int;
        let read = libc::proc_pidinfo(
            pid as c_int,
            libc::PROC_PIDTBSDINFO,
            0,
            (&raw mut info).cast(),
            size,
        );
        (read == size)
            .then(|| info.pbi_start_tvsec as i64 * 1000 + info.pbi_start_tvusec as i64 / 1000)
    }
}

/// Start time, CPU time and physical footprint: the memory Activity Monitor shows for a process.
pub fn usage(pid: u32) -> Option<Usage> {
    // SAFETY: the out structure is the V2 record the flavour asks for.
    unsafe {
        let mut info: libc::rusage_info_v2 = std::mem::zeroed();
        let read = libc::proc_pid_rusage(
            pid as c_int,
            libc::RUSAGE_INFO_V2,
            (&raw mut info).cast::<libc::rusage_info_t>(),
        );
        if read != 0 {
            return None;
        }
        let (numer, denom) = *TIMEBASE;
        let ticks = u128::from(info.ri_user_time + info.ri_system_time);
        Some(Usage {
            start: info.ri_proc_start_abstime,
            cpu: (ticks * u128::from(numer) / u128::from(denom)) as u64,
            memory: info.ri_phys_footprint,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_this_process() {
        let me = std::process::id();
        let found = entries();
        let entry = found
            .iter()
            .find(|e| e.pid == me)
            .expect("own process listed");
        assert!(!entry.name.is_empty());
        let used = usage(me).expect("own usage");
        assert!(used.memory > 0);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        let started = started_ms(me).expect("own start");
        assert!(started > 0 && started <= now);
    }
}
