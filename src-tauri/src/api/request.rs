//! Editable v1 requests. A revision covers the exact metadata and sidecar bytes.
use super::{files, mutations::reclaimable};
use crate::{failure::disk, storage::Result, ui_text::MessageKey as Msg};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};

const INVALID: Msg = files::INVALID_METADATA;
const TEXT_LIMIT: usize = 16 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub document: Value,
    pub revision: String,
    pub(super) inherited_headers: Vec<Value>,
    pub(super) inherited_auth: Value,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Save {
    Saved { snapshot: Snapshot },
    Conflict { snapshot: Snapshot },
}

fn target(root: &Path, relative: &str) -> Result<PathBuf> {
    if !relative.ends_with(".req.json") {
        return Err(files::INVALID_TARGET.into());
    }
    files::resolve(root, relative)
}

pub(super) fn inherited(root: &Path, path: &Path) -> Result<(Vec<Value>, Value)> {
    let mut lineage = vec![root.join("collection.json")];
    let mut dir = root.to_owned();
    for part in path
        .parent()
        .and_then(|p| p.strip_prefix(root).ok())
        .ok_or(files::INVALID_TARGET)?
    {
        dir.push(part);
        let manifest = dir.join("folder.json");
        match fs::symlink_metadata(&manifest) {
            Ok(_) => lineage.push(manifest),
            Err(e) if e.kind() == ErrorKind::NotFound => (),
            Err(e) => return Err(disk(e)),
        }
    }
    let mut headers: Vec<Value> = Vec::new();
    let mut auth = json!({"type":"none"});
    for entry in lineage {
        let data = files::read_json(&entry)?;
        if let Some(rows) = data.get("headers") {
            let rows = rows.as_array().ok_or(INVALID)?;
            // A folder's enabled rows replace all occurrences from ancestors with this name.
            headers.retain(|old| {
                !rows.iter().any(|new| {
                    old["name"]
                        .as_str()
                        .zip(new["name"].as_str())
                        .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b))
                        && new["enabled"].as_bool() != Some(false)
                })
            });
            headers.extend(
                rows.iter()
                    .filter(|row| row["enabled"].as_bool() != Some(false))
                    .cloned(),
            );
        }
        if let Some(value) = data.get("auth")
            && value["type"].as_str() != Some("inherit")
        {
            auth = value.clone();
        }
    }
    Ok((headers, auth))
}

fn text_file(path: &Path) -> Result<String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(disk)?
        .take((TEXT_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(disk)?;
    if bytes.len() > TEXT_LIMIT {
        return Err(Msg::NATIVE_API_REQUEST_LARGE_TEXT.into());
    }
    String::from_utf8(bytes).map_err(|_| INVALID.into())
}

pub(super) fn read(root: &Path, relative: &str) -> Result<Snapshot> {
    if relative.is_empty() {
        let (inherited_headers, inherited_auth) = inherited(root, &root.join("draft.req.json"))?;
        return Ok(Snapshot {
            document: json!({"name":"", "method":"GET","url":""}),
            revision: String::new(),
            inherited_headers,
            inherited_auth,
        });
    }
    let path = target(root, relative)?;
    let bytes = files::metadata_prefix(&path)?;
    let mut document = files::decode_json(&bytes)?;
    validate_identity(&document)?;
    let mut hash = Sha256::new();
    hash.update((bytes.len() as u64).to_le_bytes());
    hash.update(bytes);
    if let Some(sidecar) = files::body_path(&path, &document)? {
        let text = text_file(&sidecar)?;
        hash.update((text.len() as u64).to_le_bytes());
        hash.update(text.as_bytes());
        document["body"]["text"] = Value::String(text);
    }
    let (inherited_headers, inherited_auth) = inherited(root, &path)?;
    hash.update(serde_json::to_vec(&(&inherited_headers, &inherited_auth)).map_err(|_| INVALID)?);
    Ok(Snapshot {
        document,
        revision: format!("{:x}", hash.finalize()),
        inherited_headers,
        inherited_auth,
    })
}

fn validate_identity(value: &Value) -> Result<()> {
    if value["format"].as_u64() != Some(1)
        || value["seq"].as_i64().is_none()
        || !value["name"].as_str().is_some_and(|s| {
            !s.trim().is_empty() && s.len() <= 1024 && !s.chars().any(char::is_control)
        })
        || !value["method"].as_str().is_some_and(|s| {
            !s.trim().is_empty() && s.len() <= 64 && !s.chars().any(char::is_control)
        })
        || value["url"].as_str().is_none()
    {
        return Err(INVALID.into());
    }
    Ok(())
}

/// A value that is a credential whatever its variable is called: a JWT or a whole
/// `Authorization` value. Names are checked by `sensitive_name`.
pub(super) fn credential_like(value: &str) -> bool {
    let value = value.trim();
    let token = |b: u8| b.is_ascii_alphanumeric() || b"-._~+/=".contains(&b);
    let scheme = value.split_once(' ').is_some_and(|(scheme, rest)| {
        (scheme.eq_ignore_ascii_case("bearer") || scheme.eq_ignore_ascii_case("basic"))
            && rest.len() >= 8
            && rest.bytes().all(token)
    });
    let mut parts = value.split('.');
    let jwt = matches!(
        (parts.next(), parts.next(), parts.next(), parts.next()),
        (Some(head), Some(claims), Some(_), None)
            if head.starts_with("eyJ") && claims.starts_with("eyJ")
    ) && value.bytes().all(token);
    scheme || jwt
}

pub(super) fn sensitive_name(name: &str) -> bool {
    let folded = name.to_ascii_lowercase().replace(['-', '_'], "");
    [
        "authorization",
        "cookie",
        "password",
        "passwd",
        "token",
        "apikey",
        "secret",
        "credential",
        "signature",
    ]
    .iter()
    .any(|suffix| folded.contains(suffix))
}

fn literal(s: &str) -> bool {
    // A template can carry a public scheme prefix, e.g. "Bearer {{token}}".
    let value = s.trim();
    let value = value
        .strip_prefix("Bearer ")
        .or_else(|| value.strip_prefix("Basic "))
        .unwrap_or(value);
    !value.is_empty() && value != "••••" && value != "***" && !super::vars::template_only(value)
}

pub(super) fn credential_field(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().replace(['-', '_'], "").as_str(),
        "authorization"
            | "proxyauthorization"
            | "cookie"
            | "setcookie"
            | "password"
            | "resourcepassword"
            | "passwd"
            | "token"
            | "accounttoken"
            | "authtoken"
            | "xauthtoken"
            | "xcsrftoken"
            | "xxsrftoken"
            | "accesstoken"
            | "refreshtoken"
            | "idtoken"
            | "bearertoken"
            | "apikey"
            | "xapikey"
            | "secret"
            | "clientsecret"
            | "credential"
            | "signature"
            | "privatekey"
            | "passphrase"
    )
}

pub(super) fn check_secrets(doc: &Value, inherited_auth: &Value) -> Result<()> {
    let reject = Msg::NATIVE_API_REQUEST_SECRET;
    if [
        doc["body"]["text"].as_str(),
        doc["soap"]["headers"].as_str(),
    ]
    .into_iter()
    .flatten()
    .any(super::soap::has_password)
        || doc["examples"].as_array().is_some_and(|items| {
            items
                .iter()
                .any(|ex| ex["body"].as_str().is_some_and(super::soap::has_password))
        })
    {
        return Err(reject.into());
    }
    if doc["settings"]["proxy"]["password"]
        .as_str()
        .is_some_and(|s| !s.is_empty() && !super::vars::template_only(s))
    {
        return Err(reject.into());
    }
    if doc["checks"].as_array().is_some_and(|rows| {
        rows.iter().any(|r| {
            r["selector"].as_str().is_some_and(sensitive_name)
                && r["expected"].as_str().is_some_and(literal)
        })
    }) {
        return Err(reject.into());
    }
    let auth = &doc["auth"];
    if auth.as_object().is_some_and(|a| {
        a.iter()
            .any(|(k, v)| (credential_field(k) || k == "value") && v.as_str().is_some_and(literal))
    }) {
        return Err(reject.into());
    }
    let effective = if auth.is_null() || auth["type"] == "inherit" {
        inherited_auth
    } else {
        auth
    };
    let custom = effective["name"]
        .as_str()
        .filter(|s| effective["type"] == "apiKey" && !s.is_empty());
    let private =
        |s: &str| credential_field(s) || custom.is_some_and(|k| k.eq_ignore_ascii_case(s));
    for field in [
        &doc["headers"],
        &doc["params"],
        &doc["body"]["rows"],
        &doc["variables"],
        &doc["preRequest"],
    ] {
        if let Some(rows) = field.as_array()
            && rows.iter().any(|row| {
                row["name"].as_str().is_some_and(private)
                    && row["value"].as_str().is_some_and(literal)
            })
        {
            return Err(reject.into());
        }
    }
    let raw = doc["url"].as_str().ok_or(INVALID)?;
    let json_secret = |text: &str| serde_json::from_str(text).is_ok_and(|v| contains_secret(&v));
    if let Some(tcp) = doc.get("tcp")
        && (contains_secret(tcp)
            || tcp["templates"].as_array().is_some_and(|rows| {
                rows.iter()
                    .any(|r| r["content"].as_str().is_some_and(json_secret))
            })
            || tcp["rules"].as_array().is_some_and(|rows| {
                rows.iter().any(|r| {
                    r["value"].as_str().is_some_and(json_secret)
                        || r["field"].as_str().is_some_and(private)
                            && r["pattern"].as_str().is_some_and(literal)
                })
            }))
    {
        return Err(reject.into());
    }

    if doc["body"]["type"] == "json" && doc["body"]["text"].as_str().is_some_and(json_secret)
        || doc["examples"].as_array().is_some_and(|list| {
            list.iter()
                .any(|ex| contains_secret(ex) || ex["body"].as_str().is_some_and(json_secret))
        })
    {
        return Err(reject.into());
    }
    if doc["pathParams"].as_object().is_some_and(|params| {
        params
            .iter()
            .any(|(key, value)| private(key) && value.as_str().is_some_and(literal))
    }) {
        return Err(reject.into());
    }
    if [Some(raw), auth["tokenUrl"].as_str()]
        .into_iter()
        .flatten()
        .any(|address| {
            url::Url::parse(address)
                .is_ok_and(|u| u.password().is_some() || !u.username().is_empty())
                || address.split_once('?').is_some_and(|(_, q)| {
                    url::form_urlencoded::parse(q.split('#').next().unwrap_or_default().as_bytes())
                        .any(|(k, v)| private(&k) && literal(&v))
                })
        })
    {
        return Err(reject.into());
    }
    Ok(())
}

pub(super) fn contains_secret(value: &Value) -> bool {
    match value {
        Value::Array(items) => items.iter().any(contains_secret),
        Value::Object(fields) => fields.iter().any(|(key, value)| {
            (credential_field(key) && value.as_str().is_some_and(literal)) || contains_secret(value)
        }),
        _ => false,
    }
}

// Sidecars with multiple owners are never modified in place. Stage a new file first and
// commit its reference with the metadata; the old request stays readable if staging fails.
fn stage_body(request: &Path, kind: &str, text: &str) -> Result<(String, tempfile::TempPath)> {
    let parent = request.parent().ok_or(files::INVALID_TARGET)?;
    let stem = request
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(|s| s.strip_suffix(".req.json"))
        .ok_or(INVALID)?;
    let ext = match kind {
        "json" => "json",
        "xml" => "xml",
        _ => "txt",
    };
    let mut candidate = format!("{stem}.body.{ext}");
    if files::validate_name(&candidate).is_err()
        || fs::symlink_metadata(parent.join(&candidate)).is_ok()
    {
        candidate = format!("{}.body.{ext}", uuid::Uuid::new_v4());
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(disk)?;
    temp.write_all(text.as_bytes()).map_err(disk)?;
    temp.as_file().sync_all().map_err(disk)?;
    let dest = parent.join(&candidate);
    temp.persist_noclobber(&dest).map_err(|e| disk(e.error))?;
    Ok((
        candidate,
        tempfile::TempPath::try_from_path(dest).map_err(disk)?,
    ))
}

// The editor can switch body/auth types, constructing a new object. Retain extension fields
// from the current file even if an older tab never saw them.
fn editable_value(field: &str, disk: &Value, edited: &Value) -> Value {
    let known: &[&str] = match field {
        "body" => &["type", "file", "source", "text", "rows"],
        "auth" => &[
            "type",
            "username",
            "name",
            "location",
            "password",
            "secret",
            "token",
            "value",
            "grant",
            "tokenUrl",
            "clientId",
            "scope",
            "resourcePassword",
        ],
        "soap" => &[
            "version",
            "action",
            "operation",
            "headers",
            "security",
            "username",
            "passwordVariable",
            "timestamp",
        ],
        "settings" => &[
            "timeoutMs",
            "connectTimeoutMs",
            "proxy",
            "origin",
            "httpVersion",
            "maxRedirects",
            "followRedirects",
            "cookies",
            "compression",
            "maxResponseBytes",
            "verifyTls",
            "caFile",
        ],
        _ => return edited.clone(),
    };
    let mut result = edited.clone();
    if let (Some(current), Some(target)) = (disk.as_object(), result.as_object_mut()) {
        for (key, value) in current {
            if !known.contains(&key.as_str()) {
                target.insert(key.clone(), value.clone());
            }
        }
    }
    result
}

pub(super) fn save(root: &Path, relative: &str, edited: Value, revision: &str) -> Result<Save> {
    let current = read(root, relative)?;
    if current.revision != revision {
        return Ok(Save::Conflict { snapshot: current });
    }
    let path = target(root, relative)?;
    let original = files::read_json(&path)?;
    let previous_body = files::body_path(&path, &original)?;
    let mut next = original.clone();
    let next_fields = next.as_object_mut().ok_or(INVALID)?;
    for field in [
        "method",
        "url",
        "headers",
        "params",
        "pathParams",
        "auth",
        "soap",
        "settings",
        "description",
        "variables",
        "preRequest",
        "tcp",
        "extract",
        "checks",
        "examples",
        "body",
    ] {
        if let Some(val) = edited.get(field) {
            next_fields.insert(field.into(), editable_value(field, &original[field], val));
        }
    }
    validate_identity(&next)?;
    check_secrets(&next, &current.inherited_auth)?;
    let mut staged = None;
    let mut in_place = None;
    if edited.get("body").is_some()
        && let Some(body) = next.get_mut("body")
    {
        let kind = body["type"].as_str().ok_or(INVALID)?.to_owned();
        let body = body.as_object_mut().ok_or(INVALID)?;
        // The webview may echo the old filename but cannot choose a write target.
        body.remove("file");
        if matches!(kind.as_str(), "text" | "xml" | "json") {
            let text = body
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned();
            if text.len() > TEXT_LIMIT {
                return Err(Msg::NATIVE_API_REQUEST_LARGE_TEXT.into());
            }
            if text.contains(['\r', '\n']) || previous_body.is_some() {
                body.remove("text");
                let unchanged = current.document["body"]["text"].as_str() == Some(&text);
                let private = previous_body
                    .as_ref()
                    .is_some_and(|side| reclaimable(&path, side));
                if previous_body.is_some()
                    && original["body"]["type"].as_str() == Some(kind.as_str())
                    && (unchanged || private)
                {
                    body.insert("file".into(), original["body"]["file"].clone());
                    if !unchanged {
                        in_place = Some(text);
                    }
                } else {
                    let (name, guard) = stage_body(&path, &kind, &text)?;
                    body.insert("file".into(), name.into());
                    staged = Some(guard);
                }
            }
        }
    }
    // Recheck after staging. Other programs do not share the app's collection semaphore.
    let latest = read(root, relative)?;
    if latest.revision != revision {
        return Ok(Save::Conflict { snapshot: latest });
    }
    // Only a body-only update can safely replace the old sidecar in place.
    if let Some(text) = in_place.take() {
        if original == next {
            crate::maintenance::atomic_write(
                previous_body.as_ref().ok_or(INVALID)?,
                text.as_bytes(),
            )?;
        } else {
            let (name, guard) =
                stage_body(&path, next["body"]["type"].as_str().ok_or(INVALID)?, &text)?;
            next["body"]["file"] = name.into();
            staged = Some(guard);
        }
    }
    if next != original {
        files::write_json(&path, &next, true)?;
        if let Some(mut guard) = staged {
            guard.disable_cleanup(true);
        }
        if next["body"]["file"] != original["body"]["file"]
            && let Some(old) = previous_body.filter(|old| reclaimable(&path, old))
        {
            // The committed request is usable even when an external editor holds the old body open.
            let _ = fs::remove_file(old);
        }
    }
    Ok(Save::Saved {
        snapshot: read(root, relative)?,
    })
}

#[cfg(test)]
mod tests;
