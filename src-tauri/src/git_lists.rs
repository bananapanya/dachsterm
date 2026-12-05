//! The stash and tag lists of the Git view (GV.5), read through `git_run` like the graph. Nothing
//! here changes a repository; `git_apply` acts on what these list.
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    git_diff::checked,
    git_graph::check_hash,
    git_run::{GitHost, args, git_run},
    remote_exec::{Failure, Limits},
    source::Source,
    storage::Result,
};
use serde::Serialize;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_OUTPUT: usize = 2 * 1024 * 1024;
/// The most entries a list shows. Older stash entries and more tags are left to the terminal.
pub const MAX_STASHES: usize = 200;
pub const MAX_TAGS: usize = 2000;
const STASH_FIELDS: usize = 3;
const MAX_TAG: usize = 255;

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    /// `n` of `stash@{n}`.
    pub index: u32,
    pub hash: String,
    /// Seconds since the epoch.
    pub time: i64,
    /// Git's own line, such as `WIP on main: 1a2b3c4 subject` or `On main: message`.
    pub subject: String,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StashList {
    pub stashes: Vec<StashEntry>,
    pub truncated: bool,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TagList {
    /// Short names, newest first.
    pub tags: Vec<String>,
    pub truncated: bool,
}

fn limits() -> Limits {
    Limits {
        timeout: TIMEOUT,
        max_output: MAX_OUTPUT,
    }
}

/// `stash list` hands its options to `git log`, so a repository's settings cannot start a
/// signature program or change the format. No stash at all is an empty list, not an error.
fn stash_command() -> Vec<String> {
    let mut command = args([
        "stash",
        "list",
        "--no-color",
        "--no-show-signature",
        "--encoding=UTF-8",
        "-z",
        "--format=%H%x00%ct%x00%gs",
    ]);
    command.push(format!("--max-count={}", MAX_STASHES + 1));
    command
}

fn tag_command() -> Vec<String> {
    let mut command = args(["for-each-ref", "--sort=-creatordate", "--format=%(refname)"]);
    command.push(format!("--count={}", MAX_TAGS + 1));
    command.push("refs/tags".into());
    command
}

/// Hash, time and subject per entry, each field and entry ending in NUL. The position is the index.
pub(crate) fn parse_stashes(stdout: &[u8]) -> Option<StashList> {
    let fields: Vec<&[u8]> = stdout.split(|b| *b == 0).collect();
    let records = fields.len() / STASH_FIELDS;
    let mut stashes = Vec::new();
    for (index, [hash, time, subject]) in fields.as_chunks::<STASH_FIELDS>().0.iter().enumerate() {
        if index == MAX_STASHES {
            break;
        }
        // `-z` may leave the newline `stash list` puts between entries.
        let hash = std::str::from_utf8(hash).ok()?.trim();
        check_hash(hash).ok()?;
        let time = std::str::from_utf8(time).ok()?.trim().parse().ok()?;
        stashes.push(StashEntry {
            index: u32::try_from(index).ok()?,
            hash: hash.to_string(),
            time,
            subject: String::from_utf8_lossy(subject).trim().to_string(),
        });
    }
    Some(StashList {
        stashes,
        truncated: records > MAX_STASHES,
    })
}

/// A tag the app can name back to Git. Others are left out: the terminal can still reach them.
fn usable_tag(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_TAG
        && !name.starts_with('-')
        && !name.chars().any(|c| c.is_control() || c.is_whitespace())
}

pub(crate) fn parse_tags(stdout: &[u8]) -> TagList {
    let text = String::from_utf8_lossy(stdout);
    let all: Vec<&str> = text
        .lines()
        .filter_map(|line| line.trim_end_matches('\r').strip_prefix("refs/tags/"))
        .filter(|name| !name.contains('\u{fffd}') && usable_tag(name))
        .collect();
    TagList {
        truncated: all.len() > MAX_TAGS,
        tags: all.into_iter().take(MAX_TAGS).map(str::to_string).collect(),
    }
}

fn read_failure(failure: Failure) -> String {
    match failure {
        Failure::TimedOut | Failure::TooLarge => Msg::NATIVE_GIT_LISTS_READING_TOOK_TOO_LONG.into(),
        Failure::Other(message) => message,
    }
}

pub async fn stashes(host: &GitHost, root: &str) -> Result<StashList> {
    let output = git_run(host, root, &[stash_command()], limits())
        .await
        .map_err(read_failure)?;
    let stdout = checked(output, Msg::NATIVE_GIT_LISTS_STASH_LIST.text())?;
    parse_stashes(&stdout).ok_or_else(|| {
        Msg::NATIVE_GIT_DIFF_CANNOT_BE_READ.format(&[("what", &Msg::NATIVE_GIT_LISTS_STASH_LIST)])
    })
}

pub async fn tags(host: &GitHost, root: &str) -> Result<TagList> {
    let output = git_run(host, root, &[tag_command()], limits())
        .await
        .map_err(read_failure)?;
    let stdout = checked(output, Msg::NATIVE_GIT_LISTS_TAG_LIST.text())?;
    Ok(parse_tags(&stdout))
}

#[tauri::command]
pub async fn git_stash_list(
    state: tauri::State<'_, AppState>,
    source: Source,
    root: String,
) -> Result<StashList> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    stashes(&host, &root).await
}

#[tauri::command]
pub async fn git_tag_list(
    state: tauri::State<'_, AppState>,
    source: Source,
    root: String,
) -> Result<TagList> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    tags(&host, &root).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    #[test]
    fn reads_each_stash_entry_with_its_index() {
        let out = format!(
            "{A}\x001700000000\x00On main: 작업 중\x00\n{B}\x001\x00WIP on x: 1a2b subject\x00"
        );
        let list = parse_stashes(out.as_bytes()).unwrap();
        assert!(!list.truncated);
        assert_eq!(
            list.stashes,
            vec![
                StashEntry {
                    index: 0,
                    hash: A.into(),
                    time: 1700000000,
                    subject: "On main: 작업 중".into()
                },
                StashEntry {
                    index: 1,
                    hash: B.into(),
                    time: 1,
                    subject: "WIP on x: 1a2b subject".into()
                },
            ]
        );
        assert_eq!(parse_stashes(b"").unwrap().stashes, vec![]);
        assert!(parse_stashes(b"not-a-hash\x001\x00s\x00").is_none());
    }

    #[test]
    fn a_long_stash_list_is_cut_and_says_so() {
        let one = format!("{A}\x001\x00s\x00");
        let list = parse_stashes(one.repeat(MAX_STASHES + 1).as_bytes()).unwrap();
        assert_eq!(list.stashes.len(), MAX_STASHES);
        assert!(list.truncated);
    }

    #[test]
    fn tags_that_cannot_be_named_back_are_left_out() {
        let list = parse_tags(
            b"refs/tags/v1\nrefs/tags/-x\nrefs/tags/a\xffb\nrefs/tags/\xeb\xb0\xb0\xed\x8f\xac\r\n",
        );
        assert_eq!(list.tags, ["v1", "배포"]);
        assert!(!list.truncated);
    }
}
