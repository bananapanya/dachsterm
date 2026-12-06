//! Reads Claude Code's and Codex's own files on a machine and turns them into what the agent monitor
//! shows.
//!
//! The crate never opens credentials (`*.key`, `.credentials.json`) and never calls a network
//! service. Reading writes nothing: it reads session files, transcripts and the status line copies
//! the user's script saves. Only [`setup`], which the user starts, plans changes to `settings.json`
//! so that a status line script saves those copies. How the bytes arrive — direct file reads or the
//! `sh` scripts in [`protocol`] — is the caller's choice.

pub mod codex;
mod discovery;
mod ended;
pub mod fs;
mod lines;
pub mod messages;
mod monitor;
pub mod processes;
pub mod protocol;
pub mod session_changes;
mod session_file;
pub mod setup;
mod statusline;
mod track;
mod transcript;
pub mod usage;
mod view;

pub use codex::{CodexLimits, CodexMonitor, CodexWindow};
pub use discovery::{
    Chunk, Discovery, FileStat, FoundCodex, FoundSession, FoundSubagent, ReadRequest,
    RecentStatusline,
};
pub use ended::{
    ENDED_DAYS, ENDED_LISTED, ENDED_MAX, EndedReader, EndedView, FoundEnded, HEAD_MAX, Head,
    Program, parse_head,
};
pub use messages::{MessageView, Party};
pub use monitor::{Limits, MachineMonitor};
pub use session_file::{SessionFile, Status};
pub use statusline::LimitWindow;
pub use transcript::{Activity, Event, EventKind, Tokens};
pub use view::{
    CodexUsageView, Conflict, ContextView, LastUsage, MachineKind, MachineView, ProcessUse,
    SessionView, Snapshot, State, SubagentView, UsageView, Warning,
};
