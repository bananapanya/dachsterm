//! A repository's remotes and `git init` (GV.7). Adding, renaming, re-pointing and removing a
//! remote only changes the repository's config, so they run like the other actions. Anything that
//! talks to a remote (publish, sync, clone) is typed in the tab's terminal by the window instead.
//!
//! A URL is checked before Git keeps it: no password or token in it, nothing Git would read as an
//! option, and no transport that runs a command. A URL already in the config with a password or
//! token in it is listed with that part hidden, and is never sent to the window whole.
use super::{GitAction, MAX_PATH, Msg, Result, args, check_name};
use crate::{
    AppState,
    git_diff::checked,
    git_run::{GitHost, git_run},
    remote_exec::{Failure, Limits},
    source::Source,
};
use serde::Serialize;
use std::time::Duration;

const LIST_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(10),
    max_output: 1024 * 1024,
};
/// More than any repository has; the rest are left to the terminal.
const MAX_REMOTES: usize = 200;
/// Transports that run a program or read a file descriptor named in the URL itself.
const COMMAND_TRANSPORTS: [&str; 2] = ["ext", "fd"];
/// Schemes whose user part is sent to a web server, where a token often stands in for a name.
const WEB_SCHEMES: [&str; 4] = ["http", "https", "ftp", "ftps"];
/// How the common hosts' access tokens start. A user name does not look like these.
const TOKEN_PREFIXES: [&str; 9] = [
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "ghr_",
    "github_pat_",
    "glpat-",
    "gldt-",
    "glptt-",
];
/// A user part this long of only token characters is taken for a token.
const TOKEN_LENGTH: usize = 30;
pub(crate) const HIDDEN: &str = "***";

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    /// The first `url`, which fetch uses. Empty when the remote has only a push URL.
    pub fetch_url: String,
    /// `pushurl` values. Empty means push goes to the fetch URL.
    pub push_urls: Vec<String>,
    /// A URL had a password or token, which is replaced with `***` here.
    pub hidden: bool,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteList {
    pub remotes: Vec<RemoteEntry>,
    pub truncated: bool,
}

/// The `<transport>::` of a remote helper URL, and the address after it.
fn helper(url: &str) -> Option<(&str, &str)> {
    let (transport, address) = url.split_once("::")?;
    let plain = !transport.is_empty()
        && transport
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.' | '_'));
    plain.then_some((transport, address))
}

/// Where the user part of an address is, as a byte range, and whether it goes to a web server.
/// A local path has none. In `user@host:path` Git takes the text up to the first `/` as the host
/// part, so the user part is what comes before its last `@`.
fn user_part(address: &str) -> Option<(usize, usize, bool)> {
    if let Some(at) = address.find("://") {
        let scheme = &address[..at];
        let valid = scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
        if !valid {
            return None;
        }
        let start = at + 3;
        let rest = &address[start..];
        let authority = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
        let web = WEB_SCHEMES.contains(&scheme.to_ascii_lowercase().as_str());
        return authority.rfind('@').map(|end| (start, start + end, web));
    }
    let bytes = address.as_bytes();
    let drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    let host = &address[..address.find('/').unwrap_or(address.len())];
    if drive || !host.contains(':') {
        return None;
    }
    host.rfind('@').map(|end| (0, end, false))
}

fn token_like(user: &str) -> bool {
    let lower = user.to_ascii_lowercase();
    TOKEN_PREFIXES
        .iter()
        .any(|prefix| lower.starts_with(prefix))
        || (user.len() >= TOKEN_LENGTH
            && user.chars().any(|c| c.is_ascii_digit())
            && user
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')))
}

/// The password's position in a user part, also when it is written `%3A`.
fn password_at(user: &str) -> Option<usize> {
    let encoded = user.to_ascii_lowercase().find("%3a");
    match (user.find(':'), encoded) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

/// The URL with any password or token replaced by `***`, or `None` when it has neither.
pub(crate) fn hide_secret(url: &str) -> Option<String> {
    let offset = helper(url).map_or(0, |(transport, _)| transport.len() + 2);
    let (start, end, web) = user_part(&url[offset..])?;
    let (start, end) = (start + offset, end + offset);
    let user = &url[start..end];
    let kept = match password_at(user) {
        Some(at) if token_like(&user[..at]) => format!("{HIDDEN}:{HIDDEN}"),
        Some(at) => format!("{}:{HIDDEN}", &user[..at]),
        None if web && token_like(user) => HIDDEN.to_string(),
        None => return None,
    };
    Some(format!("{}{kept}{}", &url[..start], &url[end..]))
}

/// What a URL must be for Git to keep it. `ssh://git@host/x` and `git@host:x` name a user only,
/// which is allowed; a password, or a token where an HTTPS user name goes, is not.
pub(crate) fn check_url(url: &str) -> Result<()> {
    if url.is_empty()
        || url.len() > MAX_PATH
        || url.trim() != url
        || url.chars().any(char::is_control)
    {
        return Err(Msg::NATIVE_GIT_REMOTE_URL_INVALID.into());
    }
    if url.starts_with('-') {
        return Err(Msg::NATIVE_GIT_REMOTE_URL_OPTION.into());
    }
    if let Some((transport, _)) = helper(url)
        && COMMAND_TRANSPORTS.contains(&transport.to_ascii_lowercase().as_str())
    {
        return Err(Msg::NATIVE_GIT_REMOTE_URL_TRANSPORT.format(&[("transport", &transport)]));
    }
    if hide_secret(url).is_some() {
        return Err(Msg::NATIVE_GIT_REMOTE_URL_SECRET.into());
    }
    Ok(())
}

/// The commands of the GV.7 actions. A name or URL always comes after `--`.
pub(super) fn plan(action: &GitAction) -> Result<Vec<Vec<String>>> {
    let command = |parts: &[&str], values: &[&String]| {
        let mut command: Vec<String> = parts.iter().map(|part| part.to_string()).collect();
        command.push("--".into());
        command.extend(values.iter().map(|value| value.to_string()));
        Ok(vec![command])
    };
    match action {
        GitAction::RemoteAdd { name, url } => {
            check_name(name)?;
            check_url(url)?;
            command(&["remote", "add"], &[name, url])
        }
        GitAction::RemoteRename { from, to } => {
            check_name(from)?;
            check_name(to)?;
            command(&["remote", "rename"], &[from, to])
        }
        GitAction::RemoteSetUrl { name, url } => {
            check_name(name)?;
            check_url(url)?;
            command(&["remote", "set-url"], &[name, url])
        }
        GitAction::RemoteRemove { name } => {
            check_name(name)?;
            command(&["remote", "remove"], &[name])
        }
        GitAction::Init => Ok(vec![args(["init", "-q"])]),
        _ => Err(Msg::NATIVE_GIT_APPLY_GIT_NAME_IS_INVALID.into()),
    }
}

/// Every `remote.<name>.url` and `pushurl`, in the order of the config files. Names may hold dots.
fn list_command() -> Vec<String> {
    args([
        "config",
        "-z",
        "--get-regexp",
        r"^remote\..*\.(url|pushurl)$",
    ])
}

/// `key\nvalue` records ending in NUL, as `config -z` writes them.
pub(crate) fn parse_remotes(stdout: &[u8]) -> RemoteList {
    let mut remotes: Vec<RemoteEntry> = Vec::new();
    let mut truncated = false;
    for record in stdout.split(|b| *b == 0) {
        let record = String::from_utf8_lossy(record);
        let Some((key, value)) = record.split_once('\n') else {
            continue;
        };
        let Some((name, field)) = key
            .strip_prefix("remote.")
            .and_then(|rest| rest.rsplit_once('.'))
        else {
            continue;
        };
        let hidden = hide_secret(value);
        let shown: String = hidden
            .as_deref()
            .unwrap_or(value)
            .chars()
            .filter(|c| !c.is_control())
            .collect();
        let at = match remotes.iter().position(|remote| remote.name == name) {
            Some(at) => at,
            None if remotes.len() == MAX_REMOTES => {
                truncated = true;
                continue;
            }
            None => {
                remotes.push(RemoteEntry {
                    name: name.to_string(),
                    fetch_url: String::new(),
                    push_urls: Vec::new(),
                    hidden: false,
                });
                remotes.len() - 1
            }
        };
        let remote = &mut remotes[at];
        remote.hidden |= hidden.is_some();
        if field.eq_ignore_ascii_case("pushurl") {
            remote.push_urls.push(shown);
        } else if remote.fetch_url.is_empty() {
            remote.fetch_url = shown;
        }
    }
    RemoteList { remotes, truncated }
}

pub async fn remotes(host: &GitHost, root: &str) -> Result<RemoteList> {
    let output = git_run(host, root, &[list_command()], LIST_LIMITS)
        .await
        .map_err(|failure| match failure {
            Failure::TimedOut | Failure::TooLarge => {
                Msg::NATIVE_GIT_LISTS_READING_TOOK_TOO_LONG.to_string()
            }
            Failure::Other(message) => message,
        })?;
    // `--get-regexp` exits with 1 when no key matches: a repository without remotes.
    if output.exit == Some(1) && output.stderr.is_empty() {
        return Ok(parse_remotes(b""));
    }
    let stdout = checked(output, Msg::NATIVE_GIT_REMOTE_LIST.text())?;
    Ok(parse_remotes(&stdout))
}

#[tauri::command]
pub async fn git_remote_list(
    state: tauri::State<'_, AppState>,
    source: Source,
    root: String,
) -> Result<RemoteList> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    remotes(&host, &root).await
}

#[cfg(test)]
pub(super) mod tests;
