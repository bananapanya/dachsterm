//! Error text that says where an operation failed. A local disk error must not read as the
//! server's, nor a command run on the server as a file request. SFTP and FTP keep their own
//! (`sftp::failure`, `ftp::failure`).
use crate::ui_text::MessageKey as Msg;
use std::fmt::Display;

/// A file or folder on this computer: the edit copies, the transfer's local side, saved state.
pub fn disk(e: impl Display) -> String {
    Msg::NATIVE_FAILURE_LOCAL_FILE_OPERATION_FAILED.format(&[("e", &e)])
}

/// A command the app runs on the server over SSH, such as the archive helper.
pub fn remote_command(e: impl Display) -> String {
    Msg::NATIVE_FAILURE_REMOTE_COMMAND_FAILED.format(&[("e", &e)])
}

#[cfg(test)]
mod tests {
    #[test]
    fn names_where_it_failed_and_keeps_the_cause() {
        for text in [super::disk("denied"), super::remote_command("denied")] {
            assert!(text.contains("denied"), "{text}");
            assert!(!text.contains("SFTP"), "{text}");
        }
        assert_ne!(super::disk("x"), super::remote_command("x"));
    }
}
