//! The tab status hooks (AW.1): Claude Code hooks that report what the agent does to the terminal
//! tab it runs in, as an OSC 777 sequence in the hook's `terminalSequence` output. An agent the app
//! starts gets them as a `--settings` argument ([`settings_json`]); a machine's `settings.json` gets
//! them only when the user sets them up there ([`status`], [`install`], [`uninstall`]).
//!
//! Setting up adds one group per event to the user's `hooks` and never changes or removes the user's
//! own entries. The app's hooks are known by [`MARK`] in their command, and undoing removes only
//! those. `settings.json` is backed up before every change. A file that is not JSON, or whose `hooks`
//! is not an object of arrays, is not changed.

mod commands;

use super::settings::{Entries, Layout, json_string};
use super::{BACKUP, Flavor, Found, Plan, SETTINGS, SetupError, State, Step};
pub use commands::{MARK, Report, command, shell};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use std::borrow::Cow;

const KEY: &str = "hooks";

/// One hook the app adds: the event, the matcher for events that take one, and what it reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Hook {
    pub event: &'static str,
    pub matcher: Option<&'static str>,
    pub report: Report,
}

const fn hook(event: &'static str, matcher: Option<&'static str>, report: Report) -> Hook {
    Hook {
        event,
        matcher,
        report,
    }
}

/// The events and what each reports. The tab's states follow what the user must do: a question or a
/// permission request is `blocked`. `idle_prompt` notifications are left out, as they fire a minute
/// after every finished answer.
pub const HOOKS: &[Hook] = &[
    hook("SessionStart", None, Report::Session),
    hook("UserPromptSubmit", None, Report::Status("working")),
    // Moves the tab off "waiting" once a request the user answered has run.
    hook("PostToolUse", None, Report::Status("working")),
    hook("PermissionRequest", None, Report::Status("blocked")),
    // A question needs an answer, and no other event is documented to report it.
    hook(
        "PreToolUse",
        Some("AskUserQuestion"),
        Report::Status("blocked"),
    ),
    hook(
        "Notification",
        Some("permission_prompt|elicitation_dialog|elicitation_url_dialog"),
        Report::Status("blocked"),
    ),
    hook("Stop", None, Report::Status("done")),
    hook("StopFailure", None, Report::Status("error")),
    hook("SubagentStart", None, Report::Subagent("start")),
    hook("SubagentStop", None, Report::Subagent("stop")),
];

/// The hooks as one compact settings object, for `claude --settings` and the copy example.
pub fn settings_json(flavor: Flavor) -> String {
    let groups = HOOKS
        .iter()
        .map(|h| format!("{}:[{}]", json_string(h.event), compact_group(h, flavor)));
    format!("{{\"hooks\":{{{}}}}}", groups.collect::<Vec<_>>().join(","))
}

fn compact_group(hook: &Hook, flavor: Flavor) -> String {
    let matcher = hook
        .matcher
        .map(|m| format!("\"matcher\":{},", json_string(m)))
        .unwrap_or_default();
    let shell = shell(flavor)
        .map(|s| format!(",\"shell\":{}", json_string(s)))
        .unwrap_or_default();
    format!(
        "{{{matcher}\"hooks\":[{{\"type\":\"command\",\"command\":{}{shell}}}]}}",
        json_string(&command(flavor, hook.report))
    )
}

/// What the menu and the confirmation show.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookStatus {
    /// `Installed` when exactly the hooks of this version are there, `Changed` when some of the
    /// app's hooks are there but not those.
    pub state: State,
    pub settings: String,
    pub backup: String,
    /// The events setting up adds a hook to.
    pub events: Vec<String>,
    /// How many of the app's hooks the file has now.
    pub found: usize,
}

/// A hook entry as `settings.json` holds it: the event, the group's matcher, the command, its shell.
type Entry = (String, Option<String>, String, Option<String>);

/// `settings.json` read for the hooks: its entries, and the events of `hooks` with their arrays.
struct Doc<'a> {
    layout: Layout,
    entries: Entries<'a>,
    events: Vec<(String, String)>,
    exists: bool,
}

#[derive(Deserialize)]
struct Handler {
    command: Option<String>,
    shell: Option<String>,
}

fn is_ours(item: &RawValue) -> bool {
    serde_json::from_str::<Handler>(item.get())
        .ok()
        .and_then(|h| h.command)
        .is_some_and(|c| c.contains(MARK))
}

fn items(array: &str) -> Vec<&RawValue> {
    serde_json::from_str(array).unwrap_or_default()
}

/// What removing the app's hooks does to one group.
enum Edit {
    Keep,
    Drop,
    Rewrite(String),
}

impl<'a> Doc<'a> {
    fn read(found: &'a Found) -> Result<Self, SetupError> {
        let (text, entries) = super::settings_of(found)?;
        let mut events = Vec::new();
        if let Some(raw) = entries.get(KEY) {
            let map = Entries::parse(raw).ok_or(SetupError::InvalidSettings)?;
            for (event, array) in map.0 {
                serde_json::from_str::<Vec<&RawValue>>(&array)
                    .map_err(|_| SetupError::InvalidSettings)?;
                events.push((event, array.into_owned()));
            }
        }
        Ok(Doc {
            layout: Layout::of(text),
            entries,
            events,
            exists: found.settings.is_some(),
        })
    }

    /// The app's hooks in the file, in file order.
    fn ours(&self) -> Vec<Entry> {
        let mut out = Vec::new();
        for (event, array) in &self.events {
            for group in items(array) {
                let Some(fields) = Entries::parse(group.get()) else {
                    continue;
                };
                let matcher = fields
                    .get("matcher")
                    .and_then(|m| serde_json::from_str::<String>(m).ok());
                for item in fields.get("hooks").map(items).unwrap_or_default() {
                    if let Ok(Handler {
                        command: Some(command),
                        shell,
                    }) = serde_json::from_str(item.get())
                        && command.contains(MARK)
                    {
                        out.push((event.clone(), matcher.clone(), command, shell));
                    }
                }
            }
        }
        out
    }

    fn state(&self, flavor: Flavor) -> State {
        let mut found = self.ours();
        if found.is_empty() {
            return State::NotInstalled;
        }
        let mut wanted = expected(flavor);
        found.sort();
        wanted.sort();
        if found == wanted {
            State::Installed
        } else {
            State::Changed
        }
    }

    /// One group without the app's hooks.
    fn strip(&self, group: &RawValue) -> Edit {
        let Some(mut fields) = Entries::parse(group.get()) else {
            return Edit::Keep;
        };
        let list = fields.get("hooks").map(items).unwrap_or_default();
        if !list.iter().any(|item| is_ours(item)) {
            return Edit::Keep;
        }
        let rest: Vec<String> = list
            .iter()
            .filter(|item| !is_ours(item))
            .map(|item| item.get().to_owned())
            .collect();
        if rest.is_empty() {
            return Edit::Drop;
        }
        fields.set("hooks", self.layout.array(&rest, 4));
        Edit::Rewrite(self.layout.object(&fields, 3))
    }

    /// Removes the app's hooks. An event left with no group goes, and so does `hooks` left empty.
    fn remove_ours(&mut self) {
        let mut events = Vec::new();
        for (event, array) in &self.events {
            let mut kept = Vec::new();
            let mut changed = false;
            for group in items(array) {
                match self.strip(group) {
                    Edit::Keep => kept.push(group.get().to_owned()),
                    Edit::Drop => changed = true,
                    Edit::Rewrite(text) => {
                        changed = true;
                        kept.push(text);
                    }
                }
            }
            match (changed, kept.is_empty()) {
                (false, _) => events.push((event.clone(), array.clone())),
                (true, true) => {}
                (true, false) => events.push((event.clone(), self.layout.array(&kept, 2))),
            }
        }
        self.events = events;
    }

    /// Adds a group to the event's array, after the groups already there.
    fn add(&mut self, hook: &Hook, flavor: Flavor) {
        let group = self.group(hook, flavor);
        match self.events.iter().rposition(|(e, _)| e == hook.event) {
            Some(at) => {
                let mut list: Vec<String> = items(&self.events[at].1)
                    .iter()
                    .map(|item| item.get().to_owned())
                    .collect();
                list.push(group);
                self.events[at].1 = self.layout.array(&list, 2);
            }
            None => self
                .events
                .push((hook.event.to_owned(), self.layout.array(&[group], 2))),
        }
    }

    /// A group as it stands in an event's array, laid out like the file.
    fn group(&self, hook: &Hook, flavor: Flavor) -> String {
        let mut handler = Entries(vec![
            ("type".into(), Cow::Borrowed("\"command\"")),
            (
                "command".into(),
                Cow::Owned(json_string(&command(flavor, hook.report))),
            ),
        ]);
        if let Some(shell) = shell(flavor) {
            handler
                .0
                .push(("shell".into(), Cow::Owned(json_string(shell))));
        }
        let handler = self.layout.object(&handler, 5);
        let mut fields = Vec::new();
        if let Some(matcher) = hook.matcher {
            fields.push(("matcher".to_owned(), Cow::Owned(json_string(matcher))));
        }
        fields.push((
            "hooks".to_owned(),
            Cow::Owned(self.layout.array(&[handler], 4)),
        ));
        self.layout.object(&Entries(fields), 3)
    }

    /// The file with the events written back into `hooks`.
    fn file(mut self) -> Vec<u8> {
        if self.events.is_empty() {
            self.entries.remove(KEY);
        } else {
            let hooks = Entries(
                self.events
                    .into_iter()
                    .map(|(event, array)| (event, Cow::Owned(array)))
                    .collect(),
            );
            let value = self.layout.object(&hooks, 1);
            self.entries.set(KEY, value);
        }
        self.layout.file(&self.entries).into_bytes()
    }
}

fn expected(flavor: Flavor) -> Vec<Entry> {
    HOOKS
        .iter()
        .map(|h| {
            (
                h.event.to_owned(),
                h.matcher.map(str::to_owned),
                command(flavor, h.report),
                shell(flavor).map(str::to_owned),
            )
        })
        .collect()
}

pub fn status(found: &Found, flavor: Flavor) -> Result<HookStatus, SetupError> {
    let path = |name| flavor.join(&found.dir, name);
    let (state, count) = match Doc::read(found) {
        Ok(doc) => (doc.state(flavor), doc.ours().len()),
        Err(SetupError::InvalidSettings | SetupError::TooLarge) => (State::Invalid, 0),
        Err(error) => return Err(error),
    };
    Ok(HookStatus {
        state,
        settings: path(SETTINGS),
        backup: path(BACKUP),
        events: HOOKS.iter().map(|h| h.event.to_owned()).collect(),
        found: count,
    })
}

/// Adds the hooks; hooks of the app that differ (an earlier version's) are replaced. Nothing is
/// written when exactly these hooks are there.
pub fn install(found: &Found, flavor: Flavor) -> Result<Plan, SetupError> {
    let mut doc = Doc::read(found)?;
    if doc.state(flavor) == State::Installed {
        return Ok(Plan::default());
    }
    doc.remove_ours();
    for hook in HOOKS {
        doc.add(hook, flavor);
    }
    let backup = doc.exists;
    Ok(Plan {
        backup,
        steps: vec![Step::Write(SETTINGS.into(), doc.file())],
    })
}

/// Removes the app's hooks, of any version, and leaves every other entry as it is.
pub fn uninstall(found: &Found, _flavor: Flavor) -> Result<Plan, SetupError> {
    let mut doc = Doc::read(found)?;
    if doc.ours().is_empty() {
        return Err(SetupError::NotInstalled);
    }
    doc.remove_ours();
    Ok(Plan {
        backup: true,
        steps: vec![Step::Write(SETTINGS.into(), doc.file())],
    })
}

#[cfg(test)]
mod tests;
