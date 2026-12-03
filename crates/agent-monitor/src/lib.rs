//! Reads Claude Code's own files on a machine and turns them into what the agent monitor shows.
//!
//! The crate never opens credentials (`*.key`, `.credentials.json`), never calls a network service and
//! never writes anything: it reads session files, transcripts and the status line copies the user's
//! own script saves. How the bytes arrive — direct file reads or the `sh` scripts in [`protocol`] —
//! is the caller's choice.

mod discovery;
pub mod fs;
mod lines;
mod monitor;
pub mod protocol;
mod session_file;
mod statusline;
mod transcript;
mod view;

pub use discovery::{
    Chunk, Discovery, FileStat, FoundSession, FoundSubagent, ReadRequest, RecentStatusline,
};
pub use monitor::{Limits, MachineMonitor};
pub use session_file::{SessionFile, Status};
pub use statusline::LimitWindow;
pub use transcript::{Activity, Event, EventKind, Tokens};
pub use view::{
    Conflict, ContextView, LastUsage, MachineKind, MachineView, SessionView, Snapshot, State,
    SubagentView, UsageView, Warning,
};
