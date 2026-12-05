//! Which processes are the app's, and what each is for: the app itself, its web view, a local
//! tab's shell or something else it started (a proxy command, `kubectl`, the console host).
use std::collections::{HashMap, HashSet, VecDeque};

/// One process as the system lists it, before anything is asked about its usage.
pub struct Entry {
    pub pid: u32,
    pub parent: u32,
    pub name: String,
    /// The process the system holds responsible for this one, when it is not the parent. macOS
    /// starts WebKit's processes from launchd on behalf of the app.
    pub owner: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Usage {
    /// When the process started, in a unit that only orders processes of the same system.
    pub start: u64,
    /// CPU time used so far, in nanoseconds.
    pub cpu: u64,
    /// Memory the process holds for itself, in bytes.
    pub memory: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Part {
    App,
    WebView,
    /// The local tab whose shell this is, by its index in the shells given.
    Shell(usize),
    Other,
}

#[derive(Debug, PartialEq)]
pub struct Member {
    pub pid: u32,
    pub usage: Usage,
    pub part: Part,
}

/// The app's processes from `root` down, and those the system holds it responsible for. A child
/// that started before its parent has a parent ID the system reused, and is not the app's.
pub fn members(
    entries: &[Entry],
    root: u32,
    shells: &[u32],
    webview: impl Fn(&str) -> bool,
    mut usage: impl FnMut(u32) -> Option<Usage>,
) -> Vec<Member> {
    let mut children: HashMap<u32, Vec<&Entry>> = HashMap::new();
    for entry in entries {
        if entry.pid != entry.parent {
            children.entry(entry.parent).or_default().push(entry);
        }
    }
    let Some(root_usage) = usage(root) else {
        return Vec::new();
    };
    let mut seen = HashSet::from([root]);
    let mut queue = VecDeque::from([(root, root_usage, Part::App)]);
    for entry in entries.iter().filter(|e| e.owner == Some(root)) {
        if seen.insert(entry.pid)
            && let Some(found) = usage(entry.pid)
        {
            let part = if webview(&entry.name) {
                Part::WebView
            } else {
                Part::Other
            };
            queue.push_back((entry.pid, found, part));
        }
    }
    let mut members = Vec::new();
    while let Some((pid, found, part)) = queue.pop_front() {
        members.push(Member {
            pid,
            usage: found,
            part,
        });
        for child in children.get(&pid).into_iter().flatten() {
            if !seen.insert(child.pid) {
                continue;
            }
            let Some(child_usage) = usage(child.pid).filter(|u| u.start >= found.start) else {
                continue;
            };
            let part = match (shells.iter().position(|s| *s == child.pid), part) {
                (Some(index), _) => Part::Shell(index),
                (None, Part::Shell(index)) => Part::Shell(index),
                (None, Part::WebView) => Part::WebView,
                (None, _) if webview(&child.name) => Part::WebView,
                _ => Part::Other,
            };
            queue.push_back((child.pid, child_usage, part));
        }
    }
    members
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(pid: u32, parent: u32, name: &str) -> Entry {
        Entry {
            pid,
            parent,
            name: name.into(),
            owner: None,
        }
    }
    fn usage(start: u64) -> Usage {
        Usage {
            start,
            cpu: 0,
            memory: 1,
        }
    }

    #[test]
    fn sorts_the_app_tree_into_parts() {
        let entries = [
            entry(1, 0, "explorer.exe"),
            entry(10, 1, "dachsterm.exe"),
            entry(11, 10, "msedgewebview2.exe"),
            entry(12, 11, "msedgewebview2.exe"),
            entry(13, 10, "pwsh.exe"),
            entry(14, 13, "git.exe"),
            entry(15, 10, "conhost.exe"),
            entry(16, 10, "bash.exe"),
            entry(20, 1, "other.exe"),
        ];
        let found = members(
            &entries,
            10,
            &[16, 13],
            |n| n == "msedgewebview2.exe",
            |pid| Some(usage(pid as u64)),
        );
        let parts: HashMap<u32, Part> = found.iter().map(|m| (m.pid, m.part)).collect();
        assert_eq!(
            parts,
            HashMap::from([
                (10, Part::App),
                (11, Part::WebView),
                (12, Part::WebView),
                (13, Part::Shell(1)),
                (14, Part::Shell(1)),
                (15, Part::Other),
                (16, Part::Shell(0)),
            ])
        );
    }

    #[test]
    fn skips_a_child_older_than_its_reused_parent_id() {
        // Process 30 outlived its parent; the app later got that parent's ID.
        let entries = [entry(10, 1, "dachsterm.exe"), entry(30, 10, "stale.exe")];
        let found = members(
            &entries,
            10,
            &[],
            |_| false,
            |pid| Some(usage(if pid == 30 { 5 } else { 100 })),
        );
        assert_eq!(found.iter().map(|m| m.pid).collect::<Vec<_>>(), [10]);
    }

    #[test]
    fn includes_processes_the_system_holds_the_app_responsible_for() {
        let mut webkit = entry(40, 1, "com.apple.WebKit.WebContent");
        webkit.owner = Some(10);
        let mut other_app = entry(41, 1, "com.apple.WebKit.WebContent");
        other_app.owner = Some(99);
        let entries = [entry(10, 1, "DachsTerm"), webkit, other_app];
        let found = members(
            &entries,
            10,
            &[],
            |n| n.starts_with("com.apple.WebKit"),
            |pid| Some(usage(pid as u64)),
        );
        let parts: Vec<_> = found.iter().map(|m| (m.pid, m.part)).collect();
        assert_eq!(parts, [(10, Part::App), (40, Part::WebView)]);
    }

    #[test]
    fn has_nothing_when_the_app_itself_cannot_be_read() {
        let entries = [entry(10, 1, "dachsterm.exe"), entry(11, 10, "child.exe")];
        assert!(members(&entries, 10, &[], |_| false, |_| None).is_empty());
    }
}
