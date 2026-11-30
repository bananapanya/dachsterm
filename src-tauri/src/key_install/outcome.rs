//! What `install.sh` reported. Its last result line names a state and its exit code must agree;
//! anything else is an answer the app cannot vouch for, and says so instead of guessing.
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
    fn message(self) -> &'static str {
        match self {
            Self::BadInput => "서버가 공개키 형식을 받아들이지 않았습니다.",
            Self::UnsupportedOs => UNSUPPORTED,
            Self::NoAwk => "서버에 awk가 없어 키를 등록할 수 없습니다.",
            Self::NoHome => "서버의 홈 디렉터리로 이동할 수 없습니다.",
            Self::SshDirNotDir => "서버의 ~/.ssh가 디렉터리가 아니어서 등록하지 않았습니다.",
            Self::MkdirFailed => "서버에 ~/.ssh 디렉터리를 만들지 못했습니다.",
            Self::KeysSymlink => {
                "서버의 ~/.ssh/authorized_keys가 심볼릭 링크여서 등록하지 않았습니다. 링크가 가리키는 파일에 직접 추가하세요."
            }
            Self::KeysNotFile => {
                "서버의 ~/.ssh/authorized_keys가 일반 파일이 아니어서 등록하지 않았습니다."
            }
            Self::KeysUnreadable => "서버의 ~/.ssh/authorized_keys를 읽을 수 없습니다.",
            Self::KeysNotWritable => "서버의 ~/.ssh/authorized_keys에 쓸 권한이 없습니다.",
            Self::WriteFailed => "서버의 ~/.ssh/authorized_keys에 쓰지 못했습니다.",
        }
    }
}

pub const UNSUPPORTED: &str =
    "이 서버에는 키를 등록할 수 없습니다. POSIX sh가 있는 서버(Linux, macOS, BSD)만 지원합니다.";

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
    let mut message =
        "서버의 응답을 해석하지 못했습니다. 서버의 ~/.ssh/authorized_keys를 직접 확인하세요."
            .to_string();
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
        assert!(error.contains("심볼릭 링크"));
        let error = read(output("DT_RESULT unsupported_os\n", Some(21))).unwrap_err();
        assert_eq!(error, UNSUPPORTED);
    }

    #[test]
    fn an_answer_that_does_not_add_up_is_not_trusted() {
        // The script was never run under sh: cmd or PowerShell as the login shell.
        assert_eq!(read(None).unwrap_err(), UNSUPPORTED);
        // A result whose exit code disagrees, a missing one, and an unknown one.
        for (stdout, exit) in [
            ("DT_RESULT added\n", Some(10)),
            ("DT_RESULT added\n", None),
            ("", Some(2)),
            ("DT_RESULT renamed\n", Some(0)),
        ] {
            let error = read(output(stdout, exit)).unwrap_err();
            assert!(
                error.starts_with("서버의 응답을 해석하지 못했습니다."),
                "{error}"
            );
            assert!(error.ends_with("awk: syntax error"), "{error}");
        }
    }
}
