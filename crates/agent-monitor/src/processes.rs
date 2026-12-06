//! What a machine's agent processes use, read where Linux's `/proc` is: each session's process and
//! the processes it started. The poll's script prints the `stat` lines of those processes under one
//! `@@P <ticks per second> <page size> <processors>` record; the caller turns two readings into
//! CPU shares. A machine without `/proc` (a macOS server) prints none.

/// Lists the processes of every agent in `$G` and their children, recursively. `children` lists a
/// process's direct children; a kernel without it gives only the agents' own processes.
pub(crate) const SCRIPT: &str = r#"if [ -n "$G" ] && [ -r /proc/self/stat ]; then
  printf '@@P %s %s %s\n' "$(getconf CLK_TCK 2>/dev/null)" "$(getconf PAGESIZE 2>/dev/null)" "$(getconf _NPROCESSORS_ONLN 2>/dev/null)"
  w() { cat "/proc/$1/stat" 2>/dev/null; for c in $(cat "/proc/$1"/task/*/children 2>/dev/null); do w "$c"; done; }
  for p in $G; do w "$p"; done
  printf '\n@@%s\n' "$N"
fi
"#;

/// One process from its `stat` line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcStat {
    pub pid: u32,
    pub parent: u32,
    /// When it started, in ticks since boot.
    pub start: u64,
    /// User and system CPU time so far, in ticks.
    pub cpu: u64,
    /// Resident pages.
    pub resident: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcStats {
    pub ticks_per_second: u64,
    pub page_size: u64,
    pub processors: usize,
    /// Each process once, in the order listed.
    pub processes: Vec<ProcStat>,
}

/// `pid (name) state ppid ...`: the name may hold spaces and parentheses, so the fields are counted
/// from its last `)`. Field 14 and 15 are the user and system time, 22 the start, 24 the pages.
fn stat_line(line: &str) -> Option<ProcStat> {
    let (head, rest) = line.rsplit_once(')')?;
    let pid = head.split_once(' ')?.0.trim().parse().ok()?;
    let fields: Vec<&str> = rest.split_whitespace().collect();
    let field = |n: usize| fields.get(n - 3)?.parse::<u64>().ok();
    Some(ProcStat {
        pid,
        parent: u32::try_from(field(4)?).ok()?,
        start: field(22)?,
        cpu: field(14)?.saturating_add(field(15)?),
        resident: field(24)?,
    })
}

/// The `@@P` record; None when a number in its header is missing.
pub(crate) fn parse(args: &str, body: &[u8]) -> Option<ProcStats> {
    let mut header = args.split_whitespace().map(str::parse::<u64>);
    let ticks_per_second = header.next()?.ok().filter(|t| *t > 0)?;
    let page_size = header.next()?.ok().filter(|p| *p > 0)?;
    let processors = header.next()?.ok().filter(|n| *n > 0)? as usize;
    let mut processes: Vec<ProcStat> = Vec::new();
    for line in String::from_utf8_lossy(body).lines() {
        if let Some(found) = stat_line(line)
            && !processes.iter().any(|p| p.pid == found.pid)
        {
            processes.push(found);
        }
    }
    Some(ProcStats {
        ticks_per_second,
        page_size,
        processors,
        processes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const STAT: &str = "4242 (claude (main)) S 100 4242 100 34816 4242 4194304 9000 0 0 0 150 50 0 0 20 0 12 0 777000 1234567890 25600 18446744073709551615";

    #[test]
    fn reads_a_stat_line_whose_name_holds_parentheses() {
        assert_eq!(
            stat_line(STAT),
            Some(ProcStat {
                pid: 4242,
                parent: 100,
                start: 777000,
                cpu: 200,
                resident: 25600,
            })
        );
        assert_eq!(stat_line("4242 (cut) S 1"), None);
    }

    #[test]
    fn reads_the_record_once_per_process() {
        let child = "4300 (bash) S 4242 4300 100 0 0 0 0 0 0 0 7 3 0 0 20 0 1 0 778000 0 400 0";
        let body = format!("{STAT}\n{child}\n{STAT}\n");
        let stats = parse("100 4096 8", body.as_bytes()).expect("record");
        assert_eq!(stats.ticks_per_second, 100);
        assert_eq!(stats.page_size, 4096);
        assert_eq!(stats.processors, 8);
        let pids: Vec<u32> = stats.processes.iter().map(|p| p.pid).collect();
        assert_eq!(pids, [4242, 4300]);
        assert_eq!(parse(" 4096 8", b""), None);
        assert_eq!(parse("0 4096 8", b""), None);
    }
}
