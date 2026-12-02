//! What each kind of saved connection can do once it is open. SSH carries files and a shell,
//! FTP only files, and Telnet and serial only a terminal (CG.4, CG.5).
use crate::ui_text::MessageKey as Msg;
use crate::{ssh::Connections, storage::Result};
use std::sync::Arc;

impl Connections {
    pub fn ftp_session(&self, id: &str) -> Result<Arc<crate::ftp::Session>> {
        self.ftp
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or(Msg::NATIVE_CONNECTION_READY_FTP_CONNECTION_HAS_BEEN_TERMINATED.into())
    }

    /// Files can be listed and moved over this connection: SFTP or FTP.
    pub fn ready(&self, id: &str) -> Result<()> {
        match self.control(id)?.profile.protocol.as_str() {
            "ssh" => self.handle(id).map(|_| ()),
            "ftp" | "ftps" => self.ftp_session(id).map(|_| ()),
            _ => Err(Msg::NATIVE_CONNECTION_READY_THIS_CONNECTION_DOES_NOT_HAVE.into()),
        }
    }

    /// The connection's terminal takes input now: SSH once its session is up, Telnet and serial
    /// once their stream is open. Session logs, snippets, multi-input and detaching check this.
    pub fn terminal_ready(&self, id: &str) -> Result<()> {
        if self.handle(id).is_ok() || self.streaming.lock().unwrap().contains(id) {
            Ok(())
        } else {
            Err(Msg::NATIVE_CONNECTION_READY_CONNECTION_IS_NOT_READY.into())
        }
    }

    /// Where a terminal's in-band transfers (CG.8) report and write.
    pub(crate) fn inband_context(
        &self,
        id: &str,
        sink: &crate::ssh::Sink,
    ) -> Result<crate::inband::Context> {
        Ok(crate::inband::Context {
            id: id.into(),
            sink: sink.clone(),
            input: self.control(id)?.input.clone(),
            transfers: self.inband.clone(),
        })
    }

    /// A Telnet or serial terminal is connected. `finish` forgets it.
    pub(crate) fn mark_streaming(&self, id: &str) {
        self.streaming.lock().unwrap().insert(id.to_string());
    }
}
