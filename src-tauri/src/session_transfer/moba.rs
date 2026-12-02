use super::{Msg, Preview, Result, profile};
use crate::storage::Profile;
pub(super) fn moba(text: &str) -> Result<Preview> {
    let mut result = Preview::new();
    let mut active = false;
    let mut folder = String::new();
    let mut entries = vec![];
    fn flush(out: &mut Preview, folder: &str, entries: &mut Vec<(String, String)>) -> Result<()> {
        for (name, value) in entries.drain(..) {
            // #icon#type%host%port%user... : only the documented-by-export common prefix.
            let fields: Vec<_> = value.split('#').nth(2).unwrap_or("").split('%').collect();
            let get = |i: usize| fields.get(i).copied().unwrap_or("");
            // Each reason has its own line: the preview is where the user learns why a file that
            // was found gives fewer sessions than the program shows.
            let left_out = if fields.len() < 4 || fields[0] != "0" {
                Some(
                    Msg::NATIVE_SESSION_TRANSFER_BOOKMARKS_ALTERNATIVE_CONNECTION_METHODS_OR.text(),
                )
            } else if !matches!(get(19), "" | "0") {
                Some(Msg::NATIVE_SESSION_TRANSFER_SESSIONS_GOING_THROUGH_A_PROXY.text())
            } else if !get(35).is_empty() || !get(36).is_empty() {
                Some(Msg::NATIVE_SESSION_TRANSFER_SESSIONS_WITH_CERTIFICATE_REQUIREMENTS_ARE.text())
            } else if get(27) == "2" {
                Some(Msg::NATIVE_SESSION_TRANSFER_SSHV1_SESSIONS_ARE_EXCLUDED.text())
            } else {
                None
            };
            if let Some(reason) = left_out {
                out.skipped += 1;
                out.warn(reason);
                continue;
            }
            let port = fields[2].parse().unwrap_or(0);
            // `[label]` names a login the program keeps outside this file. The label is usually
            // the account, so it is offered as the user name, which the preview lets the user fix.
            fn account<'a>(value: &'a str, out: &mut Preview) -> &'a str {
                if matches!(value, "<default>" | "<username>") {
                    return "";
                }
                let label = value.strip_prefix('[').and_then(|v| v.strip_suffix(']'));
                if label.is_some() {
                    out.warn(
                        Msg::NATIVE_SESSION_TRANSFER_SESSIONS_THAT_STORE_LOGIN_INFORMATION.text(),
                    );
                }
                label.unwrap_or(value)
            }
            let mut p = profile(&name, fields[1], account(fields[3], out), port);
            fn key(p: &mut Profile, value: &str, out: &mut Preview) {
                if value.is_empty() {
                    return;
                }
                if value.contains("_CurrentDrive_")
                    || value.to_ascii_lowercase().ends_with(".ppk")
                    || value.contains("__")
                {
                    out.warn(Msg::NATIVE_SESSION_TRANSFER_PPK_OR_DRIVE_SUBSTITUTION_KEY.text());
                } else {
                    p.auth = "key".into();
                    p.key_path = value.into();
                }
            }
            key(&mut p, get(14), out);
            if !get(8).is_empty() {
                let hosts: Vec<_> = get(8).split("__PIPE__").collect();
                let ports: Vec<_> = get(9).split("__PIPE__").collect();
                let users: Vec<_> = get(10).split("__PIPE__").collect();
                let keys: Vec<_> = get(15).split("__PIPE__").collect();
                if hosts.len() > 4
                    || hosts.len() != ports.len()
                    || hosts.len() != users.len()
                    || (!get(15).is_empty() && keys.len() != hosts.len())
                {
                    out.skipped += 1;
                    out.warn(
                        Msg::NATIVE_SESSION_TRANSFER_SESSION_EXCLUDED_DUE_TO_MISMATCHED.text(),
                    );
                    continue;
                }
                let mut hops = Vec::new();
                let mut valid = true;
                for (i, host) in hosts.iter().enumerate() {
                    let mut hop = profile(
                        &Msg::NATIVE_SESSION_TRANSFER_VALUE
                            .format(&[("name", &name), ("value2", &(i + 1))]),
                        host,
                        account(users[i], out),
                        ports[i].parse().unwrap_or(0),
                    );
                    key(&mut hop, keys.get(i).copied().unwrap_or(""), out);
                    if hop.validate().is_err() {
                        valid = false;
                        break;
                    }
                    p.jump_ids.push(hop.id.clone());
                    hops.push(hop);
                }
                if !valid {
                    out.skipped += 1;
                    out.warn(Msg::NATIVE_SESSION_TRANSFER_SESSION_EXCLUDED_DUE_TO_INVALID.text());
                    continue;
                }
                for hop in hops {
                    out.add(
                        hop,
                        &Msg::NATIVE_SESSION_TRANSFER_VIA.format(&[("folder", &folder)]),
                    )?;
                }
            }
            out.add(p, folder)?;
        }
        Ok(())
    }
    for line in text.lines().map(str::trim) {
        // A section line is bracketed from end to end. A bookmark named `[DEV] web` also starts
        // with `[`, and is an entry: its line goes on to `=` and the settings.
        if line.starts_with('[') && line.ends_with(']') {
            flush(&mut result, &folder, &mut entries)?;
            folder.clear();
            active = line == "[Bookmarks]"
                || line
                    .strip_prefix("[Bookmarks_")
                    .and_then(|s| s.strip_suffix(']'))
                    .is_some_and(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()));
        } else if active && let Some((name, value)) = line.split_once('=') {
            if name == "SubRep" {
                folder = value.replace('\\', " / ");
            } else if name != "ImgNum" {
                entries.push((name.trim().into(), value.trim().into()));
            }
        }
    }
    flush(&mut result, &folder, &mut entries)?;
    result.warn(Msg::NATIVE_SESSION_TRANSFER_CONVERTS_SSH_BOOKMARK_FOLDER_HIERARCHY.text());
    Ok(result)
}
