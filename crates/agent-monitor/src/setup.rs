//! Setting up, on the user's request, the status line copy the monitor reads for usage limits, and
//! undoing it. This is the only part of the crate that plans writes; the caller carries them out on
//! the machine, directly ([`local`]) or through `sh` ([`shell`]). The tab status hooks ([`hooks`])
//! are planned the same way and carried out by the same callers.
//!
//! Setting up writes a script beside `settings.json`, keeps the `statusLine` value it replaces in a
//! record file, and points `statusLine` at the script. The script runs the replaced command, so
//! the status line the user had keeps working. Undoing puts the kept value back. Only
//! `settings.json`, the record and the script are read: never credentials.

pub mod hooks;
pub mod local;
mod scripts;
mod settings;
pub mod shell;

pub use scripts::Flavor;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use settings::{Entries, Layout, command_of, json_string};

pub const SETTINGS: &str = "settings.json";
pub const BACKUP: &str = "settings.json.dachsterm-backup";
/// The `statusLine` value the setup replaced, kept for undoing it.
pub const RECORD: &str = "agent-monitor-statusline.previous.json";
/// Settings files are a few kilobytes; a larger one is not edited.
pub const SETTINGS_MAX: usize = 1 << 20;
const KEY: &str = "statusLine";

/// What was read from the machine's Claude Code folder.
#[derive(Debug, Clone, Default)]
pub struct Found {
    /// `$CLAUDE_CONFIG_DIR` or `~/.claude`, as the machine writes it.
    pub dir: String,
    /// `None` when there is no `settings.json`.
    pub settings: Option<Vec<u8>>,
    /// `settings.json` exists but was too large to read, or is not a file.
    pub settings_unreadable: bool,
    /// What `settings.json` was when read, for writing only if it has not changed since. Only the
    /// `sh` path uses it; reading directly compares the bytes.
    pub stamp: Option<String>,
    pub record: Option<Vec<u8>>,
    pub script: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    NotInstalled,
    Installed,
    /// Set up once, but `statusLine` was changed since or a file of the setup is gone.
    Changed,
    /// `settings.json` cannot be read as JSON, so nothing is changed.
    Invalid,
}

/// What the menu and the confirmation show.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: State,
    pub settings: String,
    pub script: String,
    pub record: String,
    pub backup: String,
    /// The `statusLine.command` the setup writes.
    pub command: String,
    /// `statusLine` runs the setup's script now.
    pub ours: bool,
    /// The command the script runs after saving: the one set now when setting up, or the kept one
    /// that undoing puts back.
    pub previous: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SetupError {
    InvalidSettings,
    TooLarge,
    /// The folder's path cannot be written into the status line command.
    UnsupportedPath,
    NotInstalled,
    /// `settings.json` changed between reading and writing it.
    ChangedMeanwhile,
    ReadFailed,
    WriteFailed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    Write(String, Vec<u8>),
    Remove(String),
}

/// What to change, in order. `backup` copies `settings.json` before the first step.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Plan {
    pub backup: bool,
    pub steps: Vec<Step>,
}

#[derive(Serialize, Deserialize)]
struct Record<'a> {
    version: u32,
    command: String,
    /// The replaced value as it was written; `null` when there was none to put back.
    #[serde(borrow, rename = "statusLine")]
    status_line: Option<&'a RawValue>,
}

/// The file read and what it says about the setup.
struct Look<'a> {
    flavor: Flavor,
    dir: &'a str,
    entries: Entries<'a>,
    layout: Layout,
    command: String,
    current: Option<String>,
    ours: bool,
    record: Option<Record<'a>>,
    script: bool,
    exists: bool,
}

/// `settings.json` as text and its top-level entries; empty when there is no file.
fn settings_of(found: &Found) -> Result<(&str, Entries<'_>), SetupError> {
    if found.settings_unreadable {
        return Err(SetupError::TooLarge);
    }
    let text = match &found.settings {
        Some(bytes) if bytes.len() > SETTINGS_MAX => return Err(SetupError::TooLarge),
        Some(bytes) => std::str::from_utf8(bytes).map_err(|_| SetupError::InvalidSettings)?,
        None => "",
    };
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let entries = if text.trim().is_empty() {
        Entries(Vec::new())
    } else {
        Entries::parse(text).ok_or(SetupError::InvalidSettings)?
    };
    Ok((text, entries))
}

fn look<'a>(found: &'a Found, flavor: Flavor) -> Result<Look<'a>, SetupError> {
    let command = flavor.command(&found.dir)?;
    let (text, entries) = settings_of(found)?;
    let record: Option<Record> = found
        .record
        .as_deref()
        .and_then(|bytes| serde_json::from_slice(bytes).ok());
    let current = entries.get(KEY).and_then(command_of);
    let ours = current.as_deref().is_some_and(|current| {
        current == command || record.as_ref().is_some_and(|r| r.command == current)
    });
    Ok(Look {
        flavor,
        dir: &found.dir,
        layout: Layout::of(text),
        entries,
        command,
        current,
        ours,
        record,
        script: found.script,
        exists: found.settings.is_some(),
    })
}

impl Look<'_> {
    fn state(&self) -> State {
        match (self.ours, self.record.is_some(), self.script) {
            (true, true, true) => State::Installed,
            (true, _, _) | (false, true, _) => State::Changed,
            (false, false, _) => State::NotInstalled,
        }
    }

    /// The command kept in the record, to run after saving and to put back.
    fn kept(&self) -> Option<String> {
        let raw = self.record.as_ref()?.status_line?;
        command_of(raw.get()).filter(|c| !scripts::is_own(c))
    }

    /// What setting up now would keep running.
    fn previous(&self) -> Option<String> {
        if self.ours {
            self.kept()
        } else {
            self.current.clone().filter(|c| !scripts::is_own(c))
        }
    }

    fn path(&self, name: &str) -> String {
        self.flavor.join(self.dir, name)
    }

    fn status(&self) -> Status {
        Status {
            state: self.state(),
            settings: self.path(SETTINGS),
            script: self.path(self.flavor.script_name()),
            record: self.path(RECORD),
            backup: self.path(BACKUP),
            command: self.command.clone(),
            ours: self.ours,
            previous: self.previous(),
        }
    }

    fn settings_file(&self) -> Vec<u8> {
        self.layout.file(&self.entries).into_bytes()
    }
}

pub fn status(found: &Found, flavor: Flavor) -> Result<Status, SetupError> {
    match look(found, flavor) {
        Ok(look) => Ok(look.status()),
        Err(SetupError::InvalidSettings | SetupError::TooLarge) => {
            let path = |name| flavor.join(&found.dir, name);
            Ok(Status {
                state: State::Invalid,
                settings: path(SETTINGS),
                script: path(flavor.script_name()),
                record: path(RECORD),
                backup: path(BACKUP),
                command: flavor.command(&found.dir)?,
                ours: false,
                previous: None,
            })
        }
        Err(error) => Err(error),
    }
}

/// The new `statusLine` value: the replaced one with its other fields (`padding` and the like)
/// kept, running the script.
fn status_line(look: &Look, replaced: Option<&str>) -> String {
    let mut fields = replaced
        .and_then(Entries::parse)
        .unwrap_or(Entries(Vec::new()));
    let kind = "\"command\"".to_owned();
    match fields.0.iter().position(|(k, _)| k == "type") {
        Some(_) => fields.set("type", kind),
        None => fields.0.insert(0, ("type".into(), kind.into())),
    }
    let command = json_string(&look.command);
    if fields.get("command").is_some() {
        fields.set("command", command);
    } else {
        let after = fields
            .0
            .iter()
            .rposition(|(k, _)| k == "type")
            .map_or(0, |at| at + 1);
        fields.0.insert(after, ("command".into(), command.into()));
    }
    look.layout.object(&fields, 1)
}

pub fn install(found: &Found, flavor: Flavor) -> Result<Plan, SetupError> {
    let mut look = look(found, flavor)?;
    let script = flavor.script_name().to_owned();
    if look.ours {
        // Set up already: write what is missing, and never wrap the script around itself.
        let kept = look.record.as_ref().and_then(|r| r.status_line);
        let record = record_file(&look, kept.map(RawValue::get));
        return Ok(Plan {
            backup: false,
            steps: vec![
                Step::Write(script, flavor.script(&found.dir, look.kept().as_deref())),
                Step::Write(RECORD.into(), record),
            ],
        });
    }
    let replaced = look.entries.get(KEY).map(str::to_owned);
    // A command naming this script would run the script again: nothing to put back.
    let keep = replaced
        .as_deref()
        .filter(|raw| !command_of(raw).is_some_and(|c| scripts::is_own(&c)));
    let record = record_file(&look, keep);
    let previous = look.previous();
    let value = status_line(&look, replaced.as_deref());
    look.entries.set(KEY, value);
    Ok(Plan {
        backup: look.exists,
        steps: vec![
            Step::Write(script, flavor.script(&found.dir, previous.as_deref())),
            Step::Write(RECORD.into(), record),
            Step::Write(SETTINGS.into(), look.settings_file()),
        ],
    })
}

pub fn uninstall(found: &Found, flavor: Flavor) -> Result<Plan, SetupError> {
    let mut look = look(found, flavor)?;
    let mut steps = Vec::new();
    let mut backup = false;
    match look.state() {
        State::NotInstalled => return Err(SetupError::NotInstalled),
        _ if look.ours => {
            match look.record.as_ref().and_then(|r| r.status_line) {
                Some(raw) => {
                    let kept = raw.get().to_owned();
                    look.entries.set(KEY, kept);
                }
                None => look.entries.remove(KEY),
            }
            backup = true;
            steps.push(Step::Write(SETTINGS.into(), look.settings_file()));
        }
        // Someone set another status line since: it stays.
        _ => {}
    }
    let named = look.current.as_deref().is_some_and(scripts::is_own);
    if look.ours || !named {
        steps.push(Step::Remove(flavor.script_name().into()));
    }
    steps.push(Step::Remove(RECORD.into()));
    Ok(Plan { backup, steps })
}

fn record_file(look: &Look, kept: Option<&str>) -> Vec<u8> {
    let kept = kept.map(|raw| raw.to_owned());
    let raw = kept
        .as_deref()
        .and_then(|raw| serde_json::from_str::<&RawValue>(raw).ok());
    let record = Record {
        version: 1,
        command: look.command.clone(),
        status_line: raw,
    };
    let mut text = serde_json::to_string_pretty(&record).expect("a record always serializes");
    text.push('\n');
    text.into_bytes()
}

#[cfg(test)]
mod tests;
