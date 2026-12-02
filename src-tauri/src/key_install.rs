//! Adds a public key to a saved SSH session's `~/.ssh/authorized_keys` (IX.7), then logs in with
//! that key alone to see whether the server takes it. This is the only server file the app
//! writes, and only after the user confirmed the server, account and key in the app: nothing else
//! runs `install.sh`, and it must not be widened to other files.
mod outcome;

use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState, login_only, remote_exec,
    ssh::{Connections, Event, Secrets, Sink, route},
    storage::{Profile, Result, Store},
};
pub use outcome::{Outcome, Warning};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{Manager, ipc::Channel};
use uuid::Uuid;
use zeroize::Zeroizing;

/// Measured against OpenSSH with StrictModes (IX.0(4)). The key comes on stdin.
const SCRIPT: &str = include_str!("key_install/install.sh");
const LIMITS: remote_exec::Limits = remote_exec::Limits {
    timeout: Duration::from_secs(30),
    max_output: 64 * 1024,
};
/// The script appends without a lock, so two runs at once could add the same key twice.
static RUNNING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub outcome: Outcome,
    pub warnings: Vec<Warning>,
    pub test: Test,
}

/// The login with the new key alone. The server logs why it refuses a key and tells the client
/// only that it did, so this is the one way to know the key works.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Test {
    Passed,
    Failed {
        message: String,
    },
    /// The key has a Passphrase and none was given.
    NoPassphrase,
    /// Found behind options, which were left as they are: a login would tell nothing new.
    NotTried,
}

/// The script as one line: comment lines dropped, the rest joined with single spaces. A csh
/// login shell refuses a newline inside the quotes the script travels in.
fn one_line(script: &str) -> String {
    script
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect::<Vec<_>>()
        .join(" ")
}

struct Key {
    /// `type base64 comment`, as one authorized_keys line without options.
    line: String,
    encrypted: bool,
}

fn key_line(path: &str) -> Result<Key> {
    let public =
        crate::ssh_keys::public(path)?.ok_or(Msg::NATIVE_KEY_INSTALL_PUBLIC_KEY_NOT_FOUND)?;
    let text = public
        .key
        .to_openssh()
        .map_err(|_| Msg::NATIVE_KEY_INSTALL_CANNOT_READ_PUBLIC_KEY)?;
    let mut fields = text.split_whitespace();
    let (Some(kind), Some(body)) = (fields.next(), fields.next()) else {
        return Err(Msg::NATIVE_KEY_INSTALL_CANNOT_READ_PUBLIC_KEY.into());
    };
    let comment = crate::agent_filter::plain(public.comment.as_bytes());
    let comment = comment.split_whitespace().collect::<Vec<_>>().join(" ");
    let line = match comment.as_str() {
        "" => format!("{kind} {body}"),
        comment => format!("{kind} {body} {comment}"),
    };
    if line.len() > 8192 {
        return Err(Msg::NATIVE_KEY_INSTALL_PUBLIC_KEY_TOO_LONG.into());
    }
    Ok(Key {
        line,
        encrypted: public.encrypted,
    })
}

/// Releases the one-at-a-time slot however the run ends.
struct Running;
impl Running {
    fn take() -> Result<Self> {
        if RUNNING.swap(true, Ordering::SeqCst) {
            return Err(Msg::NATIVE_KEY_INSTALL_ANOTHER_INSTALL_RUNNING.into());
        }
        Ok(Self)
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

/// Removes the connection's entry however the run ends.
struct Registered(Arc<Connections>, String);
impl Drop for Registered {
    fn drop(&mut self) {
        self.0.finish(&self.1);
    }
}

/// Logs in to the saved session, adds the key at `key_path` (its public part) to the server's
/// `~/.ssh/authorized_keys`, and tries a login with that key alone. Login questions and host keys
/// come as the same events a terminal gets, answered with `auth_reply` and `trust_host`;
/// `disconnect` with `id` cancels. `passphrase` opens the key for the trial login only.
#[tauri::command]
pub async fn ssh_key_install(
    app: tauri::AppHandle,
    id: String,
    profile_id: String,
    key_path: String,
    passphrase: Option<String>,
    on_event: Channel<Event>,
) -> Result<Report> {
    let passphrase = Zeroizing::new(passphrase.unwrap_or_default());
    if Uuid::parse_str(&id).is_err() {
        return Err(Msg::NATIVE_COMMANDS_INVALID_CONNECTION_ID.into());
    }
    if key_path.trim().is_empty() || key_path.len() > 4096 || key_path.chars().any(char::is_control)
    {
        return Err(Msg::NATIVE_SSH_KEYS_CHECK_THE_KEY_FILE_PATH.into());
    }
    if passphrase.len() > 16384 {
        return Err(Msg::NATIVE_SSH_KEYGEN_THE_PASSPHRASE_IS_TOO_LONG.into());
    }
    if app.state::<AppState>().closing.load(Ordering::SeqCst) {
        return Err(Msg::NATIVE_COMMANDS_APPLICATION_IS_CLOSING.into());
    }
    let profile = login_only::saved_profile(&app, profile_id).await?;
    let sink: Sink = Arc::new(move |event| {
        on_event
            .send(event)
            .map_err(|_| Msg::NATIVE_KEY_INSTALL_WINDOW_CLOSED.into())
    });
    let start = login_only::request(&app, id, profile, sink).await?;
    run(Request {
        connections: start.connections,
        id: start.id,
        profile: start.profile,
        secret: start.secret,
        route: start.route,
        paths: start.paths,
        sink: start.sink,
        store: start.store,
        key_path,
        passphrase,
    })
    .await
}

/// One run: the saved session with the secrets read for it, and the key to add.
pub struct Request {
    pub connections: Arc<Connections>,
    pub id: String,
    pub profile: Profile,
    pub secret: Option<Zeroizing<String>>,
    pub route: Secrets,
    pub paths: Vec<PathBuf>,
    pub sink: Sink,
    pub store: Arc<Store>,
    /// The private key file. Its public part is added; the trial login opens it.
    pub key_path: String,
    pub passphrase: Zeroizing<String>,
}

pub async fn run(request: Request) -> Result<Report> {
    let Request {
        connections,
        id,
        profile,
        secret,
        route: secrets,
        paths,
        sink,
        store,
        key_path,
        passphrase,
    } = request;
    if profile.protocol != "ssh" {
        return Err(Msg::NATIVE_KEY_INSTALL_SSH_SESSIONS_ONLY.into());
    }
    let _running = Running::take()?;
    let path = key_path.clone();
    let key = tokio::task::spawn_blocking(move || key_line(&path))
        .await
        .map_err(|_| Msg::NATIVE_SSH_KEYS_COULD_NOT_VERIFY_THE_KEY.to_string())??;
    let trial_secrets = secrets.clone();
    let (sink, mut channels) = connections.register(&id, &profile, &secrets.hops, sink, &store)?;
    let _registered = Registered(connections.clone(), id.clone());
    let mut stopped = channels.stop.clone();
    // Nothing on the way asks for a display or this PC's agent.
    let quiet = Profile {
        forward_x11: false,
        forward_agent: false,
        ..profile
    };
    let work = async {
        let target = route::Target {
            profile: &quiet,
            secret,
            route: secrets,
            paths: &paths,
            forward_agent: false,
        };
        let route = route::open(target, &mut channels, sink.clone(), &connections, &id)
            .await
            .map_err(|e| e.to_string())?;
        sink(Event::State {
            status: "installing".into(),
            message: Msg::NATIVE_KEY_INSTALL_ADDING_PUBLIC_KEY.into(),
        })?;
        let input = format!("{}\n", key.line);
        let output = remote_exec::run_with_input(
            &route.session,
            &one_line(SCRIPT),
            input.as_bytes(),
            LIMITS,
        )
        .await
        .map_err(String::from)?;
        drop(route);
        let (outcome, warnings) = outcome::read(output)?;
        let test = if outcome == Outcome::PresentWithOptions {
            Test::NotTried
        } else if key.encrypted && passphrase.is_empty() {
            Test::NoPassphrase
        } else {
            sink(Event::State {
                status: "testing".into(),
                message: Msg::NATIVE_KEY_INSTALL_TESTING_NEW_KEY.into(),
            })?;
            // The same route with only the key: a refusal ends it, as no other method is tried.
            let trial = Profile {
                auth: "key".into(),
                key_path,
                cert_path: String::new(),
                ..quiet.clone()
            };
            let target = route::Target {
                profile: &trial,
                secret: Some(passphrase.clone()),
                route: trial_secrets,
                paths: &paths,
                forward_agent: false,
            };
            match route::open(target, &mut channels, sink.clone(), &connections, &id).await {
                Ok(_) => Test::Passed,
                Err(message) => Test::Failed {
                    message: message.to_string(),
                },
            }
        };
        Ok(Report {
            outcome,
            warnings,
            test,
        })
    };
    tokio::select! {
        biased;
        _ = stopped.wait_for(|stop| *stop) => Err(Msg::NATIVE_KEY_INSTALL_CANCELED.into()),
        result = work => result,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::{SCRIPT, key_line, one_line, outcome};
    use std::{
        fs::{self, Permissions},
        io::Write,
        os::unix::fs::PermissionsExt,
        path::{Path, PathBuf},
        process::{Command, Stdio},
    };

    fn key(comment: &str) -> String {
        format!("ssh-ed25519 AAAA{} {comment}", "B".repeat(64))
    }

    struct Home(PathBuf);
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    impl Home {
        fn new() -> Self {
            let name = format!("dachsterm-key-install-{}", uuid::Uuid::new_v4().simple());
            let dir = std::env::temp_dir().join(name);
            fs::create_dir(&dir).unwrap();
            fs::set_permissions(&dir, Permissions::from_mode(0o700)).unwrap();
            Self(dir)
        }
        fn ssh(&self, mode: u32) -> PathBuf {
            let dir = self.0.join(".ssh");
            fs::create_dir(&dir).unwrap();
            fs::set_permissions(&dir, Permissions::from_mode(mode)).unwrap();
            dir
        }
        fn keys(&self) -> PathBuf {
            self.0.join(".ssh/authorized_keys")
        }
        /// The script as the server runs it, under `sh -c` in one line.
        fn run(&self, input: &str) -> (String, i32) {
            let mut child = Command::new("/bin/sh")
                .arg("-c")
                .arg(one_line(SCRIPT))
                .env("HOME", &self.0)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(input.as_bytes())
                .unwrap();
            let output = child.wait_with_output().unwrap();
            let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
            (stdout, output.status.code().unwrap())
        }
    }
    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }
    fn result(stdout: &str) -> &str {
        stdout.lines().last().unwrap_or_default()
    }

    #[test]
    fn an_encrypted_key_line_keeps_its_comment() {
        let dir = tempfile::tempdir().unwrap();
        let phrase = uuid::Uuid::new_v4().to_string();
        let path =
            crate::ssh_keys::tests::generate(dir.path(), "locked", &["-t", "ed25519"], &phrase);
        let key = key_line(&path).unwrap();
        assert!(key.encrypted);
        assert!(
            key.line.starts_with("ssh-ed25519 ") && key.line.ends_with(" locked"),
            "{}",
            key.line
        );
    }

    #[test]
    fn the_script_is_one_line_without_history_expansion() {
        let line = one_line(SCRIPT);
        assert!(!line.contains('\n') && !line.contains('!') && !line.contains("\\\\"));
        assert!(line.starts_with("umask 077;") && line.ends_with("exit 0"));
    }

    #[test]
    fn adds_once_and_makes_what_is_missing_private() {
        let home = Home::new();
        let line = key("me@pc");
        let (stdout, code) = home.run(&format!("{line}\n"));
        assert_eq!((result(&stdout), code), ("DT_RESULT added", 0));
        assert_eq!(mode(&home.0.join(".ssh")), 0o700);
        assert_eq!(mode(&home.keys()), 0o600);
        assert_eq!(
            fs::read_to_string(home.keys()).unwrap(),
            format!("{line}\n")
        );
        // The same key again, here under another comment: the file stays as it is.
        let (stdout, code) = home.run(&format!("{}\n", key("other")));
        assert_eq!((result(&stdout), code), ("DT_RESULT present", 10));
        assert_eq!(
            fs::read_to_string(home.keys()).unwrap(),
            format!("{line}\n")
        );
    }

    #[test]
    fn leaves_other_lines_alone_and_starts_on_a_new_line() {
        let home = Home::new();
        home.ssh(0o700);
        let before = "# mine\nssh-rsa AAAACCCC old@pc\nfrom=\"10.0.0.1\" ssh-ed25519 AAAADDDD x";
        fs::write(home.keys(), before).unwrap();
        fs::set_permissions(home.keys(), Permissions::from_mode(0o644)).unwrap();
        let line = key("me@pc");
        let (stdout, code) = home.run(&format!("{line}\n"));
        assert_eq!((result(&stdout), code), ("DT_RESULT added", 0));
        assert_eq!(
            fs::read_to_string(home.keys()).unwrap(),
            format!("{before}\n{line}\n")
        );
        assert_eq!(mode(&home.keys()), 0o600);
    }

    #[test]
    fn a_key_behind_options_is_reported_and_kept() {
        let home = Home::new();
        home.ssh(0o700);
        let before = format!(
            "from=\"10.0.0.1\",command=\"echo \\\"x y\\\"\" {}\n",
            key("c")
        );
        fs::write(home.keys(), &before).unwrap();
        let (stdout, code) = home.run(&format!("{}\n", key("me@pc")));
        assert_eq!(
            (result(&stdout), code),
            ("DT_RESULT present_with_options", 11)
        );
        assert_eq!(fs::read_to_string(home.keys()).unwrap(), before);
    }

    #[test]
    fn refuses_odd_input_and_a_linked_file_without_writing() {
        let home = Home::new();
        let bad = [
            String::new(),
            format!("{}\n{}\n", key("a"), key("b")),
            format!("no-pty {}\n", key("a")),
            "-----BEGIN OPENSSH PRIVATE KEY-----\n".into(),
            "ssh-ed25519 AAAA!!!!\n".into(),
        ];
        for input in bad {
            let (stdout, code) = home.run(&input);
            assert_eq!(
                (result(&stdout), code),
                ("DT_RESULT bad_input", 20),
                "{input}"
            );
        }
        assert!(!home.0.join(".ssh").exists());

        let ssh = home.ssh(0o700);
        let elsewhere = home.0.join("elsewhere");
        fs::write(&elsewhere, "kept\n").unwrap();
        std::os::unix::fs::symlink(&elsewhere, ssh.join("authorized_keys")).unwrap();
        let (stdout, code) = home.run(&format!("{}\n", key("me")));
        assert_eq!((result(&stdout), code), ("DT_RESULT keys_symlink", 22));
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), "kept\n");
    }

    #[test]
    fn warns_about_loose_folders_without_changing_them() {
        let home = Home::new();
        let ssh = home.ssh(0o775);
        let (stdout, code) = home.run(&format!("{}\n", key("me")));
        assert_eq!(code, 0);
        assert!(stdout.contains("DT_WARN ssh_dir_writable\n"));
        assert_eq!(mode(&ssh), 0o775);
        let report = outcome::read(Some(crate::remote_exec::Output {
            stdout: stdout.into_bytes(),
            stderr: Vec::new(),
            exit: Some(code as u32),
        }))
        .unwrap();
        assert_eq!(
            report,
            (
                outcome::Outcome::Added,
                vec![outcome::Warning::SshDirWritable]
            )
        );
    }
}
