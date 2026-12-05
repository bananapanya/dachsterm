//! Who is in the agent channel and what waits for them (AW.10). Bookkeeping only, under the
//! channel's one lock: no sockets, files or processes, and the caller passes the time, so every
//! limit is tested without a server. Message text stays here until its reader takes it.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    time::{Duration, Instant},
};
use tokio::sync::watch;
use zeroize::Zeroizing;

/// One message's text, in bytes of UTF-8.
pub const MAX_MESSAGE: usize = 8 * 1024;
/// Messages one session may send in a minute.
pub const PER_MINUTE: usize = 10;
/// Messages two sessions may exchange with no input from the user in either tab before the
/// channel stops.
pub const LOOP_LIMIT: u32 = 20;
/// Unread messages one session may hold; a sender gets an error past it.
pub const INBOX_MAX: usize = 50;
pub const MEMBERS_MAX: usize = 32;
/// The screens show this much of a message: its first line.
pub const SUMMARY_CHARS: usize = 200;
/// A session joined for a tab whose shell never started.
pub const WAITING: Duration = Duration::from_secs(120);
const MINUTE: Duration = Duration::from_secs(60);
/// MCP sessions one member's clients may hold; the oldest goes first.
const SESSIONS_MAX: usize = 8;
const LOG_MAX: usize = 100;
const METHODS_MAX: usize = 16;
const NAME_CHARS: usize = 80;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Program {
    Claude,
    Codex,
}
impl Program {
    pub fn label(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
        }
    }
}

/// What keeps a member in the channel: its tab's shell, or its tab's SSH connection.
pub enum Link {
    /// Joined, and the tab's shell has not started yet.
    Waiting,
    Local {
        terminal: String,
    },
    Ssh {
        connection: String,
        /// The server's port forwarded to the channel.
        port: u16,
        /// The token file on the server, from its home folder.
        file: String,
        /// Ends the forward's task.
        stop: watch::Sender<bool>,
    },
}
/// A link without its task, to check outside the lock whether it still holds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LinkKey {
    Waiting,
    Local(String),
    Ssh(String),
}
impl Link {
    pub fn key(&self) -> LinkKey {
        match self {
            Self::Waiting => LinkKey::Waiting,
            Self::Local { terminal } => LinkKey::Local(terminal.clone()),
            Self::Ssh { connection, .. } => LinkKey::Ssh(connection.clone()),
        }
    }
}

/// What a tab says about the session it starts.
pub struct Spec {
    pub tab: String,
    pub name: String,
    pub program: Program,
    /// The agent monitor's machine ID: `local`, `wsl:<name>` or `ssh:<connection>`.
    pub machine: String,
    pub machine_label: String,
    pub folder: String,
}

pub struct Member {
    pub id: String,
    pub tab: String,
    pub name: String,
    pub program: Program,
    pub machine: String,
    pub machine_label: String,
    pub folder: String,
    pub link: Link,
    /// A file of this PC that names the channel for the agent, removed when the member goes.
    pub local_file: Option<std::path::PathBuf>,
    joined: Instant,
    joined_ms: i64,
    digest: [u8; 32],
    /// Kept only until the tab's shell gets it.
    token: Option<Zeroizing<String>>,
    inbox: VecDeque<Letter>,
    sent: VecDeque<Instant>,
    sessions: VecDeque<String>,
    /// The MCP methods its clients called, by name only.
    pub methods: BTreeSet<String>,
    /// The agent monitor's key of the session this member is, once matched.
    pub session: Option<String>,
}

pub struct Letter {
    pub from: String,
    pub from_name: String,
    pub from_program: Program,
    pub from_machine: String,
    pub at: Instant,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Party {
    pub member: String,
    pub tab: String,
    pub name: String,
}

/// One sent message as the screens show it: never its text, only the first line, shortened.
#[derive(Clone, Debug)]
pub struct Summary {
    pub id: u64,
    pub at_ms: i64,
    pub from: Party,
    pub to: Party,
    pub text: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SendError {
    Paused,
    Empty,
    TooLong,
    RateLimited,
    NoPeer,
    Ambiguous,
    ToSelf,
    InboxFull,
}

#[derive(Debug)]
pub struct Delivered {
    pub summary: Summary,
    /// The two names, when this message stopped the channel.
    pub paused: Option<[String; 2]>,
}

/// A session the agent monitor saw, as the channel needs it.
#[derive(Clone, Debug, Default)]
pub struct Seen {
    pub key: String,
    pub program: Option<Program>,
    pub cwd: Option<String>,
    pub started_ms: Option<i64>,
    pub state: String,
    pub branch: Option<String>,
    pub files: Vec<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PeerRow {
    pub id: String,
    pub name: String,
    pub machine: String,
    pub program: &'static str,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub recent_files: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub you: bool,
}

#[derive(Default)]
pub struct Hub {
    members: HashMap<String, Member>,
    paused: Option<[String; 2]>,
    /// Messages between two members since the user last typed in either tab.
    pairs: HashMap<(String, String), u32>,
    log: VecDeque<Summary>,
    next_message: u64,
}

pub fn random_hex(bytes: usize) -> String {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut raw = Zeroizing::new(vec![0u8; bytes]);
    SystemRandom::new()
        .fill(&mut raw)
        .expect("the operating system's random source failed");
    raw.iter().map(|b| format!("{b:02x}")).collect()
}

fn digest(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

/// Every byte is compared whatever the first difference, so the time says nothing of the value.
fn same(a: &[u8; 32], b: &[u8; 32]) -> bool {
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn pair(a: &str, b: &str) -> (String, String) {
    if a <= b {
        (a.into(), b.into())
    } else {
        (b.into(), a.into())
    }
}

/// Control characters and the text past the limit go: a name is shown in other agents' tools.
pub fn clean_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .filter(|c| !c.is_control())
        .take(NAME_CHARS)
        .collect();
    let clean = clean.trim();
    if clean.is_empty() {
        "agent".into()
    } else {
        clean.into()
    }
}

pub fn summary_of(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or("");
    line.chars()
        .filter(|c| !c.is_control())
        .take(SUMMARY_CHARS)
        .collect()
}

fn same_folder(a: &str, b: &str) -> bool {
    let trim = |s: &str| s.trim_end_matches(['/', '\\']).replace('\\', "/");
    let (a, b) = (trim(a), trim(b));
    !a.is_empty() && (a == b || (cfg!(windows) && a.eq_ignore_ascii_case(&b)))
}

impl Hub {
    pub fn is_empty(&self) -> bool {
        self.members.is_empty()
    }
    pub fn paused(&self) -> Option<&[String; 2]> {
        self.paused.as_ref()
    }
    pub fn member(&self, id: &str) -> Option<&Member> {
        self.members.get(id)
    }
    pub fn members(&self) -> impl Iterator<Item = &Member> {
        self.members.values()
    }
    pub fn log(&self) -> impl Iterator<Item = &Summary> {
        self.log.iter()
    }

    /// A new member and its token. The token is the member's identity from now on.
    pub fn join(
        &mut self,
        spec: Spec,
        now: Instant,
        now_ms: i64,
    ) -> Option<(String, Zeroizing<String>)> {
        if self.members.len() >= MEMBERS_MAX {
            return None;
        }
        let id = loop {
            let id = random_hex(6);
            if !self.members.contains_key(&id) {
                break id;
            }
        };
        let token = Zeroizing::new(random_hex(32));
        self.members.insert(
            id.clone(),
            Member {
                id: id.clone(),
                tab: spec.tab,
                name: clean_name(&spec.name),
                program: spec.program,
                machine: spec.machine,
                machine_label: spec.machine_label,
                folder: spec.folder,
                link: Link::Waiting,
                local_file: None,
                joined: now,
                joined_ms: now_ms,
                digest: digest(&token),
                token: Some(token.clone()),
                inbox: VecDeque::new(),
                sent: VecDeque::new(),
                sessions: VecDeque::new(),
                methods: BTreeSet::new(),
                session: None,
            },
        );
        Some((id, token))
    }

    pub fn set_local_file(&mut self, member: &str, path: std::path::PathBuf) {
        if let Some(m) = self.members.get_mut(member) {
            m.local_file = Some(path);
        }
    }

    /// The token for the shell of a waiting member's tab, once: the member then lives as long as
    /// that shell.
    pub fn take_token(&mut self, member: &str, terminal: &str) -> Option<Zeroizing<String>> {
        let m = self.members.get_mut(member)?;
        if !matches!(m.link, Link::Waiting) {
            return None;
        }
        let token = m.token.take()?;
        m.link = Link::Local {
            terminal: terminal.into(),
        };
        Some(token)
    }

    /// A waiting member's server side is ready. False when it left meanwhile.
    pub fn bind(&mut self, member: &str, link: Link) -> bool {
        match self.members.get_mut(member) {
            Some(m) if matches!(m.link, Link::Waiting) => {
                m.link = link;
                m.token = None;
                true
            }
            _ => false,
        }
    }

    /// The member a bearer token belongs to. Every member is compared, matched or not.
    pub fn authenticate(&self, presented: &str) -> Option<String> {
        if presented.is_empty() || presented.len() > 256 {
            return None;
        }
        let wanted = digest(presented);
        let mut found = None;
        for m in self.members.values() {
            if same(&m.digest, &wanted) && !matches!(m.link, Link::Waiting) {
                found = Some(m.id.clone());
            }
        }
        found
    }

    pub fn open_session(&mut self, member: &str) -> Option<String> {
        let m = self.members.get_mut(member)?;
        let id = random_hex(16);
        if m.sessions.len() >= SESSIONS_MAX {
            m.sessions.pop_front();
        }
        m.sessions.push_back(id.clone());
        Some(id)
    }
    pub fn has_session(&self, member: &str, session: &str) -> bool {
        self.members
            .get(member)
            .is_some_and(|m| m.sessions.iter().any(|s| s == session))
    }
    pub fn end_session(&mut self, member: &str, session: &str) -> bool {
        let Some(m) = self.members.get_mut(member) else {
            return false;
        };
        let before = m.sessions.len();
        m.sessions.retain(|s| s != session);
        m.sessions.len() != before
    }
    /// Remembers that the member's agent called `method`; only names the channel knows.
    pub fn note_method(&mut self, member: &str, method: &str) {
        if let Some(m) = self.members.get_mut(member)
            && m.methods.len() < METHODS_MAX
        {
            m.methods.insert(method.into());
        }
    }

    /// The member `to` names: its ID, or a name only one member has.
    fn resolve(&self, to: &str) -> Result<String, SendError> {
        let to = to.trim();
        if self.members.contains_key(to) {
            return Ok(to.into());
        }
        let mut named = self
            .members
            .values()
            .filter(|m| m.name.eq_ignore_ascii_case(to));
        match (named.next(), named.next()) {
            (Some(m), None) => Ok(m.id.clone()),
            (Some(_), Some(_)) => Err(SendError::Ambiguous),
            _ => Err(SendError::NoPeer),
        }
    }

    pub fn send(
        &mut self,
        from: &str,
        to: &str,
        text: &str,
        now: Instant,
        now_ms: i64,
    ) -> Result<Delivered, SendError> {
        if self.paused.is_some() {
            return Err(SendError::Paused);
        }
        if text.trim().is_empty() {
            return Err(SendError::Empty);
        }
        if text.len() > MAX_MESSAGE {
            return Err(SendError::TooLong);
        }
        let to = self.resolve(to)?;
        if to == from {
            return Err(SendError::ToSelf);
        }
        let sender = self.members.get_mut(from).ok_or(SendError::NoPeer)?;
        while sender
            .sent
            .front()
            .is_some_and(|t| now.duration_since(*t) >= MINUTE)
        {
            sender.sent.pop_front();
        }
        if sender.sent.len() >= PER_MINUTE {
            return Err(SendError::RateLimited);
        }
        let receiver = &self.members[&to];
        if receiver.inbox.len() >= INBOX_MAX {
            return Err(SendError::InboxFull);
        }
        let sender = &self.members[from];
        let letter = Letter {
            from: from.into(),
            from_name: sender.name.clone(),
            from_program: sender.program,
            from_machine: sender.machine_label.clone(),
            at: now,
            text: text.into(),
        };
        let party = |m: &Member| Party {
            member: m.id.clone(),
            tab: m.tab.clone(),
            name: m.name.clone(),
        };
        self.next_message += 1;
        let summary = Summary {
            id: self.next_message,
            at_ms: now_ms,
            from: party(sender),
            to: party(&self.members[&to]),
            text: summary_of(text),
        };
        self.members.get_mut(from).unwrap().sent.push_back(now);
        self.members.get_mut(&to).unwrap().inbox.push_back(letter);
        if self.log.len() >= LOG_MAX {
            self.log.pop_front();
        }
        self.log.push_back(summary.clone());
        let count = self.pairs.entry(pair(from, &to)).or_default();
        *count += 1;
        let paused = (*count >= LOOP_LIMIT).then(|| {
            let names = [summary.from.name.clone(), summary.to.name.clone()];
            self.paused = Some(names.clone());
            names
        });
        Ok(Delivered { summary, paused })
    }

    /// Hands over and forgets what waits for the member.
    pub fn take_inbox(&mut self, member: &str) -> Vec<Letter> {
        self.members
            .get_mut(member)
            .map(|m| m.inbox.drain(..).collect())
            .unwrap_or_default()
    }

    /// The user typed in the member's tab: its exchanges start counting again.
    pub fn user_input(&mut self, member: &str) {
        self.pairs.retain(|(a, b), _| a != member && b != member);
    }

    pub fn resume(&mut self) -> bool {
        self.pairs.clear();
        self.paused.take().is_some()
    }

    /// The member, gone with its unread messages and its token.
    pub fn leave(&mut self, member: &str) -> Option<Member> {
        let gone = self.members.remove(member)?;
        self.user_input(member);
        Some(gone)
    }

    /// Each member's link, to check outside the lock.
    pub fn links(&self, now: Instant) -> Vec<(String, LinkKey, bool)> {
        self.members
            .values()
            .map(|m| {
                let expired = matches!(m.link, Link::Waiting) && now - m.joined >= WAITING;
                (m.id.clone(), m.link.key(), expired)
            })
            .collect()
    }

    /// The members on `machine` matched with the sessions the agent monitor saw there. A match
    /// stays while the session is listed; a new one is made only when it is the one candidate.
    pub fn link_sessions(&mut self, machine: &str, seen: &[Seen]) {
        let claimed: Vec<String> = self
            .members
            .values()
            .filter(|m| m.machine == machine)
            .filter_map(|m| m.session.clone())
            .filter(|key| seen.iter().any(|s| &s.key == key))
            .collect();
        for m in self.members.values_mut().filter(|m| m.machine == machine) {
            if m.session.as_ref().is_some_and(|key| claimed.contains(key)) {
                continue;
            }
            m.session = None;
            let candidates: Vec<&Seen> = seen
                .iter()
                .filter(|s| s.program == Some(m.program) && !claimed.contains(&s.key))
                .filter(|s| s.started_ms.is_some_and(|t| t >= m.joined_ms - 10_000))
                .collect();
            let near: Vec<&&Seen> = candidates
                .iter()
                .filter(|s| s.cwd.as_deref().is_some_and(|c| same_folder(c, &m.folder)))
                .collect();
            m.session = match (near.as_slice(), candidates.as_slice()) {
                ([one], _) => Some(one.key.clone()),
                ([], [one]) => Some(one.key.clone()),
                _ => None,
            };
        }
    }

    /// Every member as `me` sees it, with what the agent monitor knows of each.
    pub fn peers(&self, me: &str, facts: &HashMap<String, Seen>) -> Vec<PeerRow> {
        let mut rows: Vec<PeerRow> = self
            .members
            .values()
            .filter(|m| !matches!(m.link, Link::Waiting))
            .map(|m| {
                let seen = m.session.as_ref().and_then(|key| facts.get(key));
                let folder = (!m.folder.is_empty()).then(|| m.folder.clone());
                PeerRow {
                    id: m.id.clone(),
                    name: m.name.clone(),
                    machine: m.machine_label.clone(),
                    program: m.program.label(),
                    status: seen.map_or_else(|| "unknown".into(), |s| s.state.clone()),
                    cwd: seen.and_then(|s| s.cwd.clone()).or(folder),
                    branch: seen.and_then(|s| s.branch.clone()),
                    recent_files: seen.map(|s| s.files.clone()).unwrap_or_default(),
                    you: m.id == me,
                }
            })
            .collect();
        rows.sort_by(|a, b| b.you.cmp(&a.you).then(a.name.cmp(&b.name)));
        rows
    }
}
