//! File adapters are inert parsers: no registry writes, includes, commands, or connections.
use crate::ui_text::MessageKey as Msg;
use crate::{
    settings::Bundle,
    storage::{Group, Profile, Result},
};
use serde::Serialize;
use std::collections::HashMap;
pub(crate) mod approval;
pub(crate) mod detect;
mod login;
mod proxy;
mod putty;
#[cfg(windows)]
mod registry;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    bundle: Bundle,
    warnings: Vec<String>,
    skipped: usize,
    include_plan: Option<crate::config_includes::Plan>,
    /// The program the sessions came from, offered as the group to put them under.
    source: Option<&'static str>,
}
impl Preview {
    fn new() -> Self {
        Self {
            bundle: Bundle {
                format: Some("dachsterm.sessions".into()),
                version: crate::settings::CURRENT_VERSION,
                profiles: vec![],
                groups: vec![],
                tunnels: vec![],
                templates: vec![],
            },
            warnings: vec![],
            skipped: 0,
            include_plan: None,
            source: None,
        }
    }
    fn warn(&mut self, message: &str) {
        if !self.warnings.iter().any(|w| w == message) {
            self.warnings.push(message.into());
        }
    }
    fn add(&mut self, mut p: Profile, group: &str) -> Result<()> {
        if self.bundle.profiles.len() >= 500 {
            return Err(Msg::NATIVE_SESSION_TRANSFER_UP_TO500_CAN_BE.into());
        }
        // A missing user name stays empty, never an invented account: the connection asks for it.
        if p.validate().is_err() {
            self.skipped += 1;
            self.warn(Msg::NATIVE_SESSION_TRANSFER_INVALID_HOST_PORT_OR_SESSION.text());
            return Ok(());
        }
        let mut parent = None;
        for part in group.split(" / ").filter(|v| !v.is_empty()) {
            if part.len() > 100 {
                return Err(Msg::NATIVE_SESSION_TRANSFER_GROUP_NAME_EXCEEDS_LENGTH_LIMIT.into());
            }
            let id = if let Some(g) = self
                .bundle
                .groups
                .iter()
                .find(|g| g.name == part && g.parent_id == parent)
            {
                g.id.clone()
            } else {
                if self.bundle.groups.len() >= 100 {
                    return Err(Msg::NATIVE_SESSION_TRANSFER_GROUPS_CAN_BE_IMPORTED_UP.into());
                }
                let id = uuid::Uuid::new_v4().to_string();
                self.bundle.groups.push(Group {
                    id: id.clone(),
                    name: part.into(),
                    parent_id: parent.clone(),
                    sort_order: 0,
                });
                id
            };
            parent = Some(id);
        }
        p.group_id = parent;
        if p.username.is_empty() {
            self.warn(Msg::NATIVE_SESSION_TRANSFER_SESSIONS_WITHOUT_A_USERNAME_PROMPT.text());
        }
        self.bundle.profiles.push(p);
        Ok(())
    }
}
fn profile(name: &str, host: &str, username: &str, port: u16) -> Profile {
    Profile::imported(name, host, username, port)
}
pub(crate) fn decode(data: &[u8], encoding: &str) -> Result<String> {
    let (codec, skip) = if data.starts_with(&[0xff, 0xfe]) {
        (encoding_rs::UTF_16LE, 2)
    } else if data.starts_with(&[0xfe, 0xff]) {
        (encoding_rs::UTF_16BE, 2)
    } else {
        (
            match encoding {
                "utf-8" => encoding_rs::UTF_8,
                "windows-1252" => encoding_rs::WINDOWS_1252,
                "cp949" => encoding_rs::EUC_KR,
                _ => {
                    return Err(Msg::NATIVE_SESSION_TRANSFER_UNSUPPORTED_FILE_ENCODING.into());
                }
            },
            if data.starts_with(&[0xef, 0xbb, 0xbf]) {
                3
            } else {
                0
            },
        )
    };
    let (text, errors) = codec.decode_without_bom_handling(&data[skip..]);
    if errors || text.contains('\0') {
        return Err(Msg::NATIVE_SESSION_TRANSFER_FILE_ENCODING_MISMATCH_PLEASE_VERIFY.into());
    }
    Ok(text.into_owned())
}

pub(crate) fn parse(data: &[u8], format: &str, encoding: &str) -> Result<Preview> {
    if data.len() > crate::maintenance::MAX_CONFIG_BYTES {
        return Err(Msg::NATIVE_SESSION_TRANSFER_SETTINGS_FILE_MUST_BE_UNDER.into());
    }
    let text = zeroize::Zeroizing::new(decode(data, encoding)?);
    if text.lines().count() > 20000 {
        return Err(Msg::NATIVE_SESSION_TRANSFER_CONFIGURATION_FILE_MUST_HAVE_FEWER.into());
    }
    let format = if format == "auto" {
        if text.trim_start().starts_with('{') {
            "dachsterm"
        } else if text.starts_with("Windows Registry Editor Version 5.00")
            || text.starts_with("REGEDIT4")
        {
            "putty"
        } else if text.lines().any(|l| l.trim().starts_with("[Bookmarks")) {
            "mobaxterm"
        } else if text.lines().any(|l| {
            l.trim()
                .get(..4)
                .is_some_and(|s| s.eq_ignore_ascii_case("host"))
                && l.trim()
                    .chars()
                    .nth(4)
                    .is_some_and(|c| c.is_whitespace() || c == '=')
        }) {
            "openssh"
        } else {
            return Err(Msg::NATIVE_SESSION_TRANSFER_FORMAT_NOT_FOUND_PLEASE_SELECT.into());
        }
    } else {
        format
    };
    let result = match format {
        "dachsterm" => {
            let bundle: Bundle = serde_json::from_str(&text)
                .map_err(|_| Msg::NATIVE_SESSION_TRANSFER_DACHSTERM_JSON_SCHEMA_ERROR.text())?;
            crate::settings::validate_bundle(&bundle)?;
            Preview {
                bundle,
                ..Preview::new()
            }
        }
        "putty" => putty(&text)?,
        "mobaxterm" => moba(&text)?,
        "openssh" => openssh(&text)?,
        _ => {
            return Err(Msg::NATIVE_SESSION_TRANSFER_UNSUPPORTED_IMPORT_FORMAT.into());
        }
    };
    finish(result, format)
}
/// What every import gets before its preview: no secrets, trust or auto-start come along.
fn finish(mut result: Preview, format: &str) -> Result<Preview> {
    result.source = detect::label(format);
    for p in &mut result.bundle.profiles {
        p.last_connected = None;
        p.has_secret = false;
    }
    for c in &mut result.bundle.tunnels {
        c.auto_start = false;
    }
    login::pageant_elsewhere(&mut result);
    if format != "dachsterm" {
        result.warn(Msg::NATIVE_SESSION_TRANSFER_EXTERNAL_FORMAT_SUPPORT_IS_DETAILED.text());
    }
    crate::settings::check_import_paths(&result.bundle).map(|_| result)
}

// Registry strings only recognize the escapes emitted by regedit; never execute a .reg file.
fn reg_string(value: &str) -> Option<String> {
    let inner = value.strip_prefix('"')?.strip_suffix('"')?;
    let mut out = String::new();
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            let c = chars.next()?;
            if c != '\\' && c != '"' {
                return None;
            }
            out.push(c);
        } else {
            out.push(c);
        }
    }
    Some(out)
}
fn unescape_session(value: &str) -> Option<String> {
    let mut bytes = Vec::new();
    let source = value.as_bytes();
    let mut i = 0;
    while i < source.len() {
        if source[i] == b'%' {
            let hex = source.get(i + 1..i + 3)?;
            bytes.push(u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?);
            i += 3;
        } else {
            bytes.push(source[i]);
            i += 1;
        }
    }
    String::from_utf8(bytes).ok()
}
fn putty(text: &str) -> Result<Preview> {
    let mut result = Preview::new();
    let mut name: Option<String> = None;
    let mut values = HashMap::<String, String>::new();
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            putty::session(&mut result, name.take(), &mut values)?;
            name = line
                .strip_prefix("[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\")
                .and_then(|s| s.strip_suffix(']'))
                .and_then(unescape_session);
        } else if name.is_some()
            && let Some((key, value)) = line.split_once('=')
        {
            let Some(key) = reg_string(key.trim()) else {
                continue;
            };
            if !putty::FIELDS.contains(&key.as_str()) {
                continue;
            }
            let value = value.trim();
            let parsed = if let Some(v) = value.strip_prefix("dword:") {
                u32::from_str_radix(v, 16).ok().map(|n| n.to_string())
            } else {
                reg_string(value)
            };
            values.insert(
                key,
                parsed.ok_or(Msg::NATIVE_SESSION_TRANSFER_PUTTY_FIELD_FORMAT_ERROR.text())?,
            );
        }
    }
    putty::session(&mut result, name, &mut values)?;
    result.warn(Msg::NATIVE_SESSION_TRANSFER_PUTTY_REG_CONVERTS_BASIC_CONNECTION.text());
    Ok(result)
}

mod moba;
use moba::moba;

pub(crate) fn words(line: &str) -> Result<Vec<String>> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return Ok(vec![]);
    }
    let end = line
        .find(|c: char| c.is_whitespace() || c == '=')
        .unwrap_or(line.len());
    let keyword = &line[..end];
    let rest = line[end..].trim_start();
    let rest = rest.strip_prefix('=').unwrap_or(rest).trim_start();
    let mut out = vec![keyword.into()];
    let mut word = String::new();
    let mut quoted = false;
    for c in rest.chars() {
        match c {
            '"' => quoted = !quoted,
            '#' if !quoted => break,
            c if c.is_whitespace() && !quoted => {
                if !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                }
            }
            c => word.push(c),
        }
    }
    if quoted {
        return Err(
            Msg::NATIVE_SESSION_TRANSFER_OPENSSH_CONFIGURATION_HAS_UNMATCHED_QUOTATION.into(),
        );
    }
    if !word.is_empty() {
        out.push(word);
    }
    Ok(out)
}
pub(crate) fn glob(pattern: &str, value: &str) -> bool {
    let p = pattern.as_bytes();
    let v = value.as_bytes();
    let (mut i, mut j, mut star, mut retry) = (0, 0, None, 0);
    while j < v.len() {
        if i < p.len() && (p[i] == b'?' || p[i].eq_ignore_ascii_case(&v[j])) {
            i += 1;
            j += 1;
        } else if i < p.len() && p[i] == b'*' {
            star = Some(i);
            i += 1;
            retry = j;
        } else if let Some(s) = star {
            retry += 1;
            j = retry;
            i = s + 1;
        } else {
            return false;
        }
    }
    while i < p.len() && p[i] == b'*' {
        i += 1;
    }
    i == p.len()
}
fn endpoint(value: &str) -> Option<(String, u16)> {
    let (host, port) = value.rsplit_once(':')?;
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let port = port.parse::<u16>().ok()?;
    (!host.is_empty() && port > 0).then(|| (host.into(), port))
}
fn tunnel(
    profile_id: &str,
    kind: &str,
    listen: &str,
    target: Option<&str>,
) -> Result<crate::tunnels::Config> {
    let port = if let Ok(port) = listen.parse::<u16>() {
        port
    } else {
        let (host, port) = endpoint(listen)
            .ok_or(Msg::NATIVE_SESSION_TRANSFER_TUNNEL_RECEIVER_ADDRESS_FORMAT_ERROR.text())?;
        if !matches!(host.as_str(), "127.0.0.1" | "localhost") {
            return Err(Msg::NATIVE_SESSION_TRANSFER_ONLY_CONVERTS_LOOPBACK_IPV4_TUNNELS.into());
        }
        port
    };
    let (host, target_port) = if kind == "dynamic" {
        ("127.0.0.1".into(), 1)
    } else {
        endpoint(target.ok_or(Msg::NATIVE_SESSION_TRANSFER_MISSING_TUNNEL_DESTINATION.text())?)
            .ok_or(Msg::NATIVE_SESSION_TRANSFER_TUNNEL_DESTINATION_FORMAT_ERROR.text())?
    };
    let c = crate::tunnels::Config {
        id: uuid::Uuid::new_v4().to_string(),
        profile_id: profile_id.into(),
        name: format!("{kind} {port}"),
        kind: kind.into(),
        port,
        host,
        target_port,
        auto_start: false,
    };
    c.validate()?;
    Ok(c)
}
fn openssh(text: &str) -> Result<Preview> {
    let mut result = Preview::new();
    let mut lines = vec![];
    let mut aliases = vec![];
    for line in text.lines() {
        let mut w = words(line)?;
        if w.is_empty() {
            continue;
        }
        proxy::keyword(&mut w, line);
        if matches!(w[0].as_str(), "match" | "include") {
            return Err(Msg::NATIVE_SESSION_TRANSFER_MATCH_IS_NOT_SUPPORTED_INCLUDE.into());
        }
        if w.len() < 2 {
            return Err(Msg::NATIVE_SESSION_TRANSFER_OPENSSH_DIRECTIVE_HAS_NO_VALUE.into());
        }
        if w[0] == "host" {
            for a in &w[1..] {
                if !a.contains(['*', '?', '!']) && !aliases.contains(a) {
                    aliases.push(a.clone());
                }
            }
        }
        lines.push(w);
    }
    if aliases.len() > 500 {
        return Err(Msg::NATIVE_SESSION_TRANSFER_UP_TO500_CAN_BE.into());
    }
    let declared = aliases.clone();
    let mut jumps = Vec::new();
    for alias in aliases {
        let mut applies = true;
        let mut values = HashMap::new();
        let mut forwards = vec![];
        for w in &lines {
            if w[0] == "host" {
                applies = w[1..]
                    .iter()
                    .any(|p| !p.starts_with('!') && glob(p, &alias))
                    && !w[1..]
                        .iter()
                        .any(|p| p.strip_prefix('!').is_some_and(|p| glob(p, &alias)));
            } else if applies {
                values.entry(w[0].as_str()).or_insert(&w[1..]);
                if matches!(
                    w[0].as_str(),
                    "localforward" | "remoteforward" | "dynamicforward"
                ) {
                    forwards.push(w);
                }
            }
        }
        let get = |key: &str| values.get(key).map_or("", |v: &&[String]| v[0].as_str());
        let Some(proxy) = proxy::openssh(&mut result, &values) else {
            continue;
        };
        let host = if get("hostname").is_empty() {
            alias.as_str()
        } else {
            get("hostname")
        };
        if host.contains(['%', '$', '~']) || get("user").contains(['%', '$']) {
            result.skipped += 1;
            result.warn(
                Msg::NATIVE_SESSION_TRANSFER_EXCLUDED_CONNECTION_TARGETS_REQUIRING_TOKEN.text(),
            );
            continue;
        }
        let mut p = profile(
            &alias,
            host,
            get("user"),
            if get("port").is_empty() {
                22
            } else {
                get("port").parse().unwrap_or(0)
            },
        );
        p.proxy = proxy;
        let key = get("identityfile");
        if !matches!(key, "" | "none") {
            if key.contains(['%', '$', '~']) {
                result.warn(
                    Msg::NATIVE_SESSION_TRANSFER_RECONFIGURE_ENVIRONMENT_VARIABLES_HOME_DIRECTORY
                        .text(),
                );
            } else {
                p.auth = "key".into();
                p.key_path = key.into();
            }
        }
        login::openssh(&mut result, &mut p, get);
        for (name, slot) in [
            ("connecttimeout", &mut p.timeout),
            ("serveraliveinterval", &mut p.keepalive),
        ] {
            if let Ok(n) = get(name).parse::<u64>() {
                if (5..=if name == "connecttimeout" { 120 } else { 300 }).contains(&n) {
                    *slot = n;
                } else {
                    result.warn(Msg::NATIVE_SESSION_TRANSFER_VALUES_OUTSIDE_THE_TIMEOUT_OR.text());
                }
            }
        }
        let id = p.id.clone();
        if !matches!(get("proxyjump"), "" | "none") {
            jumps.push((id.clone(), get("proxyjump").to_string()));
        }
        result.add(p, "")?;
        if result.bundle.profiles.iter().any(|p| p.id == id) {
            for w in forwards {
                let kind = match w[0].as_str() {
                    "localforward" => "local",
                    "remoteforward" => "remote",
                    _ => "dynamic",
                };
                match tunnel(&id, kind, &w[1], w.get(2).map(String::as_str)) {
                    Ok(c) => result.bundle.tunnels.push(c),
                    Err(_) => result.warn(
                        Msg::NATIVE_SESSION_TRANSFER_EXCLUDED_UNIX_SOCKETS_LOOPBACK_AND.text(),
                    ),
                }
            }
        }
    }
    for (id, value) in jumps {
        let mut ids = Vec::new();
        let mut valid = true;
        for part in value.split(',') {
            if ids.len() >= crate::routes::MAX_HOPS || part.contains(['%', '$', '~', '/']) {
                valid = false;
                break;
            }
            let (user, address) = part
                .rsplit_once('@')
                .map_or((None, part), |(u, a)| (Some(u), a));
            let (host, port) = if address.starts_with('[') || address.matches(':').count() == 1 {
                match endpoint(address) {
                    Some((h, p)) => (h, Some(p)),
                    None => {
                        valid = false;
                        break;
                    }
                }
            } else {
                (address.to_string(), None)
            };
            let known = result
                .bundle
                .profiles
                .iter()
                .find(|p| p.name == host)
                .cloned();
            if known.is_none() && declared.contains(&host) {
                valid = false;
                break;
            }
            if let Some(p) = &known
                && user.is_none()
                && port.is_none()
            {
                ids.push(p.id.clone());
                continue;
            }
            let mut hop = known.unwrap_or_else(|| {
                profile(
                    &Msg::NATIVE_SESSION_TRANSFER_JUMP_HOST.format(&[("host", &host)]),
                    &host,
                    "",
                    22,
                )
            });
            hop.id = uuid::Uuid::new_v4().to_string();
            hop.name = Msg::NATIVE_SESSION_TRANSFER_JUMP_HOST2.format(&[("part", &part)]);
            if let Some(u) = user {
                hop.username = u.into();
            }
            if let Some(p) = port {
                hop.port = p;
            }
            let hop_id = hop.id.clone();
            result.add(hop, Msg::NATIVE_SESSION_TRANSFER_OPENSSH_JUMP_HOST.text())?;
            if !result.bundle.profiles.iter().any(|p| p.id == hop_id) {
                valid = false;
                break;
            }
            ids.push(hop_id);
        }
        if valid {
            if let Some(p) = result.bundle.profiles.iter_mut().find(|p| p.id == id) {
                p.jump_ids = ids;
            }
        } else {
            result.bundle.profiles.retain(|p| p.id != id);
            result.skipped += 1;
            result.warn(
                Msg::NATIVE_SESSION_TRANSFER_EXCLUDED_SESSIONS_WITH_UNCONVERTIBLE_PROXYJUMP.text(),
            );
        }
    }
    // Remove dependent sessions too; never fall back to direct connection after a missing hop.
    loop {
        let invalid: Vec<_> = result
            .bundle
            .profiles
            .iter()
            .filter(|p| crate::routes::resolve(p, &result.bundle.profiles).is_err())
            .map(|p| p.id.clone())
            .collect();
        if invalid.is_empty() {
            break;
        }
        result.skipped += invalid.len();
        result.bundle.profiles.retain(|p| !invalid.contains(&p.id));
        result.warn(Msg::NATIVE_SESSION_TRANSFER_EXCLUDED_CYCLIC_DUPLICATE_MISSING_OR.text());
    }
    result
        .bundle
        .tunnels
        .retain(|t| result.bundle.profiles.iter().any(|p| p.id == t.profile_id));
    result.warn(Msg::NATIVE_SESSION_TRANSFER_CONVERTS_OPENSSH_EXPLICIT_HOST_INITIAL.text());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn external_gateway_keys_and_putty_tunnels_are_inert() {
        let mut fields = vec![""; 37];
        fields[0] = "0";
        fields[1] = "inside.example";
        fields[2] = "22";
        fields[3] = "app";
        fields[8] = "gateway.example";
        fields[9] = "2222";
        fields[10] = "gate";
        fields[14] = "C:/keys/app";
        fields[15] = "C:/keys/gate";
        fields[19] = "0";
        let source = format!(
            "[Bookmarks]\nSubRep=Prod\\Seoul\nInside=#109#{}#MobaFont",
            fields.join("%")
        );
        let p = parse(source.as_bytes(), "mobaxterm", "utf-8").unwrap();
        assert_eq!(p.bundle.profiles.len(), 2);
        assert_eq!(
            p.bundle.profiles[1].jump_ids,
            vec![p.bundle.profiles[0].id.clone()]
        );
        assert_eq!(p.bundle.profiles[1].key_path, "C:/keys/app");
        fields[19] = "5";
        let bad = format!("[Bookmarks]\nUnsafe=#109#{}#MobaFont", fields.join("%"));
        assert!(
            parse(bad.as_bytes(), "mobaxterm", "utf-8")
                .unwrap()
                .bundle
                .profiles
                .is_empty()
        );
        let putty = "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Lab]\n\"Protocol\"=\"ssh\"\n\"HostName\"=\"lab.example\"\n\"UserName\"=\"user\"\n\"PortForwardings\"=\"L8080=localhost:80,R8081=localhost:81,D1080=\"";
        let p = parse(putty.as_bytes(), "putty", "utf-8").unwrap();
        assert_eq!(p.bundle.tunnels.len(), 3);
        assert!(p.bundle.tunnels.iter().all(|t| !t.auto_start));
    }

    #[test]
    fn proxyjump_tunnels_and_hierarchy_remap_as_one_transaction() {
        let source=b"Host gateway\n HostName jump.example\n User gate\nHost inside\n HostName internal.example\n User app\n ProxyJump gateway\n LocalForward 18080 localhost:80\n RemoteForward 18081 localhost:81\n DynamicForward 1080\n";
        let p = parse(source, "openssh", "utf-8").unwrap();
        assert_eq!(p.bundle.profiles.len(), 2);
        assert_eq!(p.bundle.tunnels.len(), 3);
        assert_eq!(
            p.bundle.profiles[1].jump_ids,
            vec![p.bundle.profiles[0].id.clone()]
        );
        let dir = tempfile::tempdir().unwrap();
        let store = crate::storage::Store::open(&dir.path().join("db")).unwrap();
        crate::settings::import(&store, &serde_json::to_vec(&p.bundle).unwrap()).unwrap();
        let all = store.list().unwrap().profiles;
        let end = all.iter().find(|p| p.name == "inside").unwrap();
        let route = crate::routes::resolve(end, &all).unwrap();
        assert_eq!(route.len(), 2);
        assert_ne!(route[0].id, p.bundle.profiles[0].id);
        assert!(
            store
                .tunnel_configs()
                .unwrap()
                .iter()
                .all(|t| !t.auto_start && t.profile_id == end.id)
        );
        assert!(store.delete(&route[0].id).is_err());
    }
    #[test]
    fn unsupported_and_cyclic_hops_never_become_direct() {
        for text in [
            "Host a\nUser u\nProxyJump b\nHost b\nUser u\nProxyJump a",
            "Host a\nUser u\nProxyJump b\nHost b\nUser u\nProxyCommand nc -X 4 -x p %h %p",
        ] {
            let p = parse(text.as_bytes(), "openssh", "utf-8").unwrap();
            assert!(p.bundle.profiles.is_empty());
        }
        // A hop with a command keeps it (for the preview to approve, CG.2), never a direct hop.
        let text = "Host a\nUser u\nProxyJump b\nHost b\nUser u\nProxyCommand unsafe %h";
        let p = parse(text.as_bytes(), "openssh", "utf-8").unwrap();
        let b = p.bundle.profiles.iter().find(|p| p.name == "b").unwrap();
        assert_eq!(b.proxy.as_ref().unwrap().command(), Some("unsafe %h"));
        assert_eq!(
            p.bundle
                .profiles
                .iter()
                .find(|p| p.name == "a")
                .unwrap()
                .jump_ids,
            std::slice::from_ref(&b.id)
        );
    }

    #[test]
    fn putty_utf16_registry_is_inert_and_ppk_is_not_misrepresented() {
        let source = "Windows Registry Editor Version 5.00\r\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Lab%20SSH]\r\n\"HostName\"=\"lab.example\"\r\n\"Protocol\"=\"ssh\"\r\n\"UserName\"=\"tester\"\r\n\"PortNumber\"=dword:000008ae\r\n\"PublicKeyFile\"=\"C:\\\\keys\\\\test.ppk\"\r\n[HKEY_CURRENT_USER\\Unrelated]\r\n\"HostName\"=\"ignored.example\"";
        let mut bytes = vec![0xff, 0xfe];
        bytes.extend(source.encode_utf16().flat_map(u16::to_le_bytes));
        let p = parse(&bytes, "auto", "utf-8").unwrap();
        assert_eq!(p.bundle.profiles.len(), 1);
        let s = &p.bundle.profiles[0];
        assert_eq!(
            (&*s.name, &*s.host, s.port),
            ("Lab SSH", "lab.example", 2222)
        );
        assert_eq!(s.auth, "password");
        assert!(s.key_path.is_empty());
        assert!(p.warnings.iter().any(|s| s.contains("PPK")));
    }
    #[test]
    fn putty_telnet_comes_in_without_a_key_or_password() {
        let text = "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\switch]\n\"Protocol\"=\"telnet\"\n\"HostName\"=\"sw1.example\"\n\"PublicKeyFile\"=\"C:\\\\k\"\n\"PortForwardings\"=\"L8080=localhost:80\"";
        let p = parse(text.as_bytes(), "putty", "utf-8").unwrap();
        let s = &p.bundle.profiles[0];
        assert_eq!(
            (s.protocol.as_str(), s.port, s.auth.as_str()),
            ("telnet", 23, "interactive")
        );
        assert!(s.key_path.is_empty() && p.bundle.tunnels.is_empty());
    }
    #[test]
    fn putty_proxy_and_non_ssh_are_skipped() {
        let text = "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\proxy]\n\"Protocol\"=\"ssh\"\n\"ProxyMethod\"=dword:00000005\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\serial]\n\"Protocol\"=\"serial\"";
        let p = parse(text.as_bytes(), "putty", "utf-8").unwrap();
        assert!(p.bundle.profiles.is_empty());
        assert_eq!(p.skipped, 2);
    }
    #[test]
    fn moba_folders_encoding_and_missing_username_are_preserved() {
        let text = "[Bookmarks_1]\nSubRep=개발\\서울\nImgNum=41\n테스트= #109#0%lab.example%22%tester%%-1%-1#MobaFont\n빈계정= #109#0%empty.example%2222%%%\nrdp= #91#4%desktop.example%3389%%%\n[Passwords]\nignored=never-import\n";
        let (bytes, _, errors) = encoding_rs::EUC_KR.encode(text);
        assert!(!errors);
        assert!(parse(&bytes, "auto", "utf-8").is_err());
        let p = parse(&bytes, "auto", "cp949").unwrap();
        assert_eq!(p.bundle.groups[0].name, "개발");
        assert_eq!(p.bundle.groups[1].name, "서울");
        assert_eq!(
            p.bundle.groups[1].parent_id.as_ref(),
            Some(&p.bundle.groups[0].id)
        );
        assert_eq!(p.bundle.profiles.len(), 2);
        assert_eq!(p.bundle.profiles[0].name, "테스트");
        assert!(p.bundle.profiles[1].username.is_empty());
        assert_eq!(p.skipped, 1);
        assert!(!serde_json::to_string(&p).unwrap().contains("never-import"));
    }
    #[test]
    fn moba_names_in_brackets_are_bookmarks_and_stored_logins_give_their_label() {
        // Reported: a file whose bookmark names all began with `[DEV]` or `[PRD]` gave no sessions,
        // because each of those lines was read as the start of another section.
        let text = "[Bookmarks]\nSubRep=\nImgNum=42\n[DEV]10.0.0.1-web/app=#109#0%10.0.0.1%8022%[app]%%-1%-1#MobaFont\n[PRD]db=#109#0%10.0.0.2%22%dba%%-1%-1#MobaFont\n[PortForwarding]\nx=#109#0%never.example%22%u%%\n";
        let p = parse(text.as_bytes(), "auto", "utf-8").unwrap();
        let read: Vec<_> = (p.bundle.profiles.iter())
            .map(|p| {
                (
                    p.name.as_str(),
                    p.host.as_str(),
                    p.port,
                    p.username.as_str(),
                )
            })
            .collect();
        assert_eq!(
            read,
            [
                ("[DEV]10.0.0.1-web/app", "10.0.0.1", 8022, "app"),
                ("[PRD]db", "10.0.0.2", 22, "dba")
            ]
        );
        assert_eq!(p.skipped, 0);
        assert!(p.warnings.iter().any(|w| w.contains("저장된 로그인 정보")));
    }
    #[test]
    fn moba_entries_left_out_each_say_why() {
        fn ssh(set: (usize, &str)) -> String {
            let mut fields = vec![""; 37];
            fields[..4].copy_from_slice(&["0", "lab.example", "22", "u"]);
            fields[set.0] = set.1;
            fields.join("%")
        }
        let text = format!(
            "[Bookmarks]\nwsl= #105#14%Ubuntu%%\nbroken=plain\nproxy= #109#{}\ncert= #109#{}\nv1= #109#{}\n",
            ssh((19, "2")),
            ssh((35, "x")),
            ssh((27, "2"))
        );
        let p = parse(text.as_bytes(), "mobaxterm", "utf-8").unwrap();
        assert!(p.bundle.profiles.is_empty());
        assert_eq!(p.skipped, 5);
        for reason in [
            "SSH가 아닌 북마크",
            "프록시를 거치는",
            "인증서 조건",
            "SSHv1",
        ] {
            assert!(p.warnings.iter().any(|w| w.contains(reason)), "{reason}");
        }
    }
    #[test]
    fn openssh_first_value_patterns_quotes_and_proxy_skip() {
        let text = "Host lab other\n HostName=lab.example\n User \"test user\" # comment\n Port 2222\n IdentityFile \"C:/keys/test key\"\nHost other\n ProxyCommand command\nHost * !other\n User fallback\n Port 22\nHost *\n ConnectTimeout 9\n";
        let p = parse(text.as_bytes(), "openssh", "utf-8").unwrap();
        assert_eq!(
            p.bundle.profiles.len(),
            2,
            "the ProxyCommand host waits for approval"
        );
        assert_eq!(p.skipped, 0);
        let command = p.bundle.profiles[1]
            .proxy
            .as_ref()
            .and_then(|x| x.command());
        assert_eq!(command, Some("command"));
        let s = &p.bundle.profiles[0];
        assert_eq!(s.name, "lab");
        assert_eq!(s.port, 2222);
        assert_eq!(s.username, "test user");
        assert_eq!(s.key_path, "C:/keys/test key");
        assert_eq!(s.auth, "key");
        assert_eq!(s.timeout, 9);
    }
    #[test]
    fn openssh_does_not_evaluate_external_or_conditional_configuration() {
        for source in [
            "Host lab\n Include extra.conf",
            "Match exec \"anything\"\nHost lab",
        ] {
            assert!(parse(source.as_bytes(), "openssh", "utf-8").is_err());
        }
        let p = parse(
            b"Host *\n User defaults\nHost a\n User later\n",
            "openssh",
            "utf-8",
        )
        .unwrap();
        assert_eq!(p.bundle.profiles[0].username, "defaults");
    }
    #[test]
    fn limits_and_unknown_formats_fail_closed() {
        assert!(
            parse(
                &vec![b'x'; crate::maintenance::MAX_CONFIG_BYTES + 1],
                "putty",
                "utf-8"
            )
            .is_err()
        );
        assert!(parse(b"unrecognized", "auto", "utf-8").is_err());
        assert!(parse(b"Host a\nUser \"unfinished", "openssh", "utf-8").is_err());
        assert!(parse(b"Host a\nUser x", "openssh", "bogus").is_err());
    }
    #[test]
    fn converted_data_roundtrips_v2_with_new_ids_and_no_credentials() {
        let p = parse(
            b"Host lab\nHostName lab.example\nUser tester",
            "openssh",
            "utf-8",
        )
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let store = crate::storage::Store::open(&dir.path().join("db")).unwrap();
        let data = serde_json::to_vec(&p.bundle).unwrap();
        assert_eq!(crate::settings::import(&store, &data).unwrap(), 1);
        let stored = store.list().unwrap();
        assert_ne!(stored.profiles[0].id, p.bundle.profiles[0].id);
        assert!(!stored.profiles[0].has_secret);
        let exported = crate::settings::export(&store).unwrap();
        let p = parse(&exported, "auto", "utf-8").unwrap();
        assert_eq!(p.bundle.version, crate::settings::CURRENT_VERSION);
        assert_eq!(p.bundle.format.as_deref(), Some("dachsterm.sessions"));
        assert_eq!(p.bundle.profiles[0].host, "lab.example");
    }
}
