//! What `install.sh` reported. Its last result line names a state and its exit code must agree;
//! anything else is an answer the app cannot vouch for, and says so instead of guessing.
use crate::ui_text::MessageKey as Msg;
use crate::{remote_exec::Output, storage::Result};
use serde::Serialize;

/// The file has the key afterwards.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Added,
    /// Already there without options. The file was not touched.
    Present,
    /// Already there behind options such as `from=`, which may refuse this PC. Not touched either.
    PresentWithOptions,
}

/// Said before the result line. The key went in, and the server may still refuse it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Warning {
    /// Group or others can write the home folder, which StrictModes may refuse.
    HomeWritable,
    SshDirWritable,
    /// The file could not be made 0600.
    ChmodFailed,
}

/// Why nothing was written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Refusal {
    BadInput,
    UnsupportedOs,
    NoAwk,
    NoHome,
    SshDirNotDir,
    MkdirFailed,
    KeysSymlink,
    KeysNotFile,
    KeysUnreadable,
    KeysNotWritable,
    WriteFailed,
}

impl Refusal {
    fn message(self) -> Msg {
        match self {
            Self::BadInput => Msg::NATIVE_KEY_INSTALL_BAD_INPUT,
            Self::UnsupportedOs => UNSUPPORTED,
            Self::NoAwk => Msg::NATIVE_KEY_INSTALL_NO_AWK,
            Self::NoHome => Msg::NATIVE_KEY_INSTALL_NO_HOME,
            Self::SshDirNotDir => Msg::NATIVE_KEY_INSTALL_SSH_DIR_NOT_DIR,
            Self::MkdirFailed => Msg::NATIVE_KEY_INSTALL_MKDIR_FAILED,
            Self::KeysSymlink => Msg::NATIVE_KEY_INSTALL_KEYS_SYMLINK,
            Self::KeysNotFile => Msg::NATIVE_KEY_INSTALL_KEYS_NOT_FILE,
            Self::KeysUnreadable => Msg::NATIVE_KEY_INSTALL_KEYS_UNREADABLE,
            Self::KeysNotWritable => Msg::NATIVE_KEY_INSTALL_KEYS_NOT_WRITABLE,
            Self::WriteFailed => Msg::NATIVE_KEY_INSTALL_WRITE_FAILED,
        }
    }
}

pub const UNSUPPORTED: Msg = Msg::NATIVE_KEY_INSTALL_UNSUPPORTED_SERVER;

enum State {
    Done(Outcome),
    Refused(Refusal),
}

/// A result token and the exit code the script gives with it.
fn state(token: &str) -> Option<(State, u32)> {
    use {Outcome::*, Refusal::*, State::*};
    Some(match token {
        "added" => (Done(Added), 0),
        "present" => (Done(Present), 10),
        "present_with_options" => (Done(PresentWithOptions), 11),
        "bad_input" => (Refused(BadInput), 20),
        "unsupported_os" => (Refused(UnsupportedOs), 21),
        "no_awk" => (Refused(NoAwk), 21),
        "no_home" => (Refused(NoHome), 22),
        "ssh_dir_not_dir" => (Refused(SshDirNotDir), 22),
        "keys_symlink" => (Refused(KeysSymlink), 22),
        "keys_not_file" => (Refused(KeysNotFile), 22),
        "mkdir_failed" => (Refused(MkdirFailed), 23),
        "keys_unreadable" => (Refused(KeysUnreadable), 23),
        "keys_not_writable" => (Refused(KeysNotWritable), 23),
        "write_failed" => (Refused(WriteFailed), 23),
        _ => return None,
    })
}

fn warning(token: &str) -> Option<Warning> {
    Some(match token {
        "home_writable" => Warning::HomeWritable,
        "ssh_dir_writable" => Warning::SshDirWritable,
        "chmod_failed" => Warning::ChmodFailed,
        _ => return None,
    })
}

/// `None` is a server that never ran the script under `sh`.
pub fn read(output: Option<Output>) -> Result<(Outcome, Vec<Warning>)> {
    let output = output.ok_or(UNSUPPORTED)?;
    let text = String::from_utf8_lossy(&output.stdout);
    let mut warnings = Vec::new();
    let mut result = None;
    // Lines before the script's own come from the login shell's rc files and are ignored; only
    // the script prints these prefixes, and its result line is its last.
    for line in text.lines().map(|line| line.trim_end_matches('\r')) {
        if let Some(token) = line.strip_prefix("DT_WARN ") {
            if let Some(found) = warning(token)
                && !warnings.contains(&found)
            {
                warnings.push(found);
            }
        } else if let Some(token) = line.strip_prefix("DT_RESULT ") {
            result = Some(token.to_string());
        }
    }
    let understood = result.as_deref().and_then(state);
    match understood {
        Some((State::Done(outcome), code)) if output.exit == Some(code) => Ok((outcome, warnings)),
        Some((State::Refused(refusal), code)) if output.exit == Some(code) => {
            Err(refusal.message().into())
        }
        _ => Err(unexplained(&output)),
    }
}

/// No result line, an unknown one, or an exit code that does not match it.
fn unexplained(output: &Output) -> String {
    let detail = crate::agent_filter::plain_up_to(
        String::from_utf8_lossy(&output.stderr)
            .lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default()
            .as_bytes(),
        200,
    );
    let mut message = Msg::NATIVE_KEY_INSTALL_UNEXPLAINED_RESPONSE.to_string();
    if !detail.is_empty() {
        message.push_str(&format!(" · {detail}"));
    }
    message
}

#[cfg(test)]
mod tests {
    use super::*;

    fn output(stdout: &str, exit: Option<u32>) -> Option<Output> {
        Some(Output {
            stdout: stdout.as_bytes().to_vec(),
            stderr: b"awk: syntax error\n".to_vec(),
            exit,
        })
    }

    #[test]
    fn reads_each_outcome_with_its_warnings() {
        assert_eq!(
            read(output("DT_RESULT added\n", Some(0))).unwrap(),
            (Outcome::Added, vec![])
        );
        assert_eq!(
            read(output(
                "motd\r\nDT_WARN home_writable\nDT_WARN ssh_dir_writable\nDT_WARN later_kind\nDT_RESULT added\n",
                Some(0)
            ))
            .unwrap(),
            (
                Outcome::Added,
                vec![Warning::HomeWritable, Warning::SshDirWritable]
            )
        );
        assert_eq!(
            read(output("DT_RESULT present\n", Some(10))).unwrap().0,
            Outcome::Present
        );
        assert_eq!(
            read(output("DT_RESULT present_with_options", Some(11)))
                .unwrap()
                .0,
            Outcome::PresentWithOptions
        );
    }

    #[test]
    fn a_refusal_says_why_nothing_was_written() {
        let error = read(output("DT_RESULT keys_symlink\n", Some(22))).unwrap_err();
        assert_eq!(error, Msg::NATIVE_KEY_INSTALL_KEYS_SYMLINK.text());
        let error = read(output("DT_RESULT unsupported_os\n", Some(21))).unwrap_err();
        assert_eq!(error, UNSUPPORTED.text());
    }

    #[test]
    fn an_answer_that_does_not_add_up_is_not_trusted() {
        // The script was never run under sh: cmd or PowerShell as the login shell.
        assert_eq!(read(None).unwrap_err(), UNSUPPORTED.text());
        // A result whose exit code disagrees, a missing one, and an unknown one.
        for (stdout, exit) in [
            ("DT_RESULT added\n", Some(10)),
            ("DT_RESULT added\n", None),
            ("", Some(2)),
            ("DT_RESULT renamed\n", Some(0)),
        ] {
            let error = read(output(stdout, exit)).unwrap_err();
            assert!(
                error.starts_with(Msg::NATIVE_KEY_INSTALL_UNEXPLAINED_RESPONSE.text()),
                "{error}"
            );
            assert!(error.ends_with("awk: syntax error"), "{error}");
        }
    }
}
