//! Convert interchange documents to collection v1. Publish a collection only after every
//! request and sidecar was written successfully in a sibling staging directory.
mod archives;
mod bruno;
mod curl;
mod export;
pub(crate) mod mock_preview;
mod openapi;
mod postman;
mod public;
pub(crate) mod reimport;
#[cfg(test)]
mod tests;
pub(super) mod wsdl;

use super::{
    collection, commands::with_collections, files, mutations, path_text, register, registered,
    request,
};
use crate::{failure::disk, storage::Result, ui_text::MessageKey as Msg};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::AppHandle;
use zeroize::Zeroizing;

const INVALID: Msg = Msg::NATIVE_API_EXCHANGE_FORMAT;
const LIMIT: Msg = Msg::NATIVE_API_EXCHANGE_LIMIT;
const MAX_BYTES: usize = 16 * 1024 * 1024;

#[derive(Default, Serialize)]
pub struct Report {
    #[serde(skip)]
    excluded_values: std::collections::BTreeSet<String>,
    root: String,
    requests: usize,
    folders: usize,
    environments: usize,
    renamed: Vec<Rename>,
    issues: Vec<Issue>,
}

#[derive(Serialize)]
struct Rename {
    from: String,
    to: String,
}
#[derive(Serialize)]
struct Issue {
    kind: &'static str,
    location: String,
}

impl Report {
    fn warn(&mut self, kind: &'static str, location: &str) {
        if self.issues.len() < collection::MAX_ENTRIES
            && !self
                .issues
                .last()
                .is_some_and(|i| i.kind == kind && i.location == location)
        {
            self.issues.push(Issue {
                kind,
                location: location.to_owned(),
            });
        }
    }
}

struct Plan {
    meta: Value,
    items: Vec<Node>,
    environments: Vec<Value>,
}

struct Node {
    meta: Value,
    children: Option<Vec<Node>>,
}

fn string<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}
fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}
fn pairs(value: &Value) -> impl Iterator<Item = (&String, &Value)> {
    value.as_object().into_iter().flatten()
}
fn value_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        v => v.to_string(),
    }
}
fn description(value: &Value) -> &str {
    value
        .as_str()
        .or_else(|| value["content"].as_str())
        .unwrap_or("")
}

fn portable_name(
    dir: &Path,
    original: &str,
    ext: &str,
    report: &mut Report,
) -> Result<(String, PathBuf)> {
    let composed = icu_normalizer::ComposingNormalizerBorrowed::new_nfc().normalize(original);
    let mut stem: String = composed
        .trim()
        .chars()
        .take(80)
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    stem = stem.trim_matches([' ', '.']).to_owned();
    while stem.len() > 160 {
        stem.pop();
    }
    // The byte cut can end on a space or a dot, which Windows and the name check refuse.
    stem.truncate(stem.trim_end_matches([' ', '.']).len());
    if stem.is_empty() {
        stem = "Untitled".into();
    }
    if files::validate_name(&stem).is_err()
        || files::reserved_root_name(&stem)
        || ["collection.json", "folder.json"]
            .iter()
            .any(|s| stem.eq_ignore_ascii_case(s))
        || stem.to_ascii_lowercase().ends_with(".req.json")
    {
        stem = format!("_{stem}");
    }
    for i in 1..=collection::MAX_ENTRIES {
        let name = if i == 1 {
            stem.clone()
        } else {
            format!("{stem} ({i})")
        };
        let path = dir.join(format!("{name}{ext}"));
        match fs::symlink_metadata(&path) {
            Ok(_) => continue,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(disk(e)),
        }
        if name != original {
            report.renamed.push(Rename {
                from: original.into(),
                to: name.clone(),
            });
        }
        return Ok((name, path));
    }
    Err(LIMIT.into())
}

fn save_nodes(
    dir: &Path,
    nodes: Vec<Node>,
    depth: usize,
    inherited: &Value,
    report: &mut Report,
) -> Result<()> {
    if depth > collection::MAX_DEPTH {
        return Err(LIMIT.into());
    }
    for (i, Node { mut meta, children }) in nodes.into_iter().enumerate() {
        if report.requests + report.folders >= collection::MAX_ENTRIES {
            return Err(LIMIT.into());
        }
        let (name, path) = portable_name(
            dir,
            string(&meta, "name"),
            if children.is_some() { "" } else { ".req.json" },
            report,
        )?;
        meta["seq"] = (i + 1).into();
        meta["name"] = name.into();
        meta["format"] = 1.into();
        super::env::rows(&meta)?;
        if let Some(children) = children {
            fs::create_dir(&path).map_err(disk)?;
            files::write_json(&path.join("folder.json"), &meta, false)?;
            report.folders += 1;
            let auth = if meta["auth"].is_object() && meta["auth"]["type"] != "inherit" {
                &meta["auth"]
            } else {
                inherited
            };
            save_nodes(&path, children, depth + 1, auth, report)?;
        } else {
            request::check_secrets(&meta, inherited)?;
            if let Some(text) = meta["body"]["text"]
                .as_str()
                .filter(|s| s.contains(['\n', '\r']))
            {
                let ext = match string(&meta["body"], "type") {
                    "json" => "json",
                    "xml" => "xml",
                    _ => "txt",
                };
                let filename = format!("{}.body.{ext}", string(&meta, "name"));
                fs::write(dir.join(&filename), text.as_bytes()).map_err(disk)?;
                let body = meta["body"].as_object_mut().ok_or(INVALID)?;
                body.remove("text");
                body.insert("file".into(), filename.into());
            }
            files::write_json(&path, &meta, false)?;
            report.requests += 1;
        }
    }
    Ok(())
}

fn save_env(root: &Path, mut env: Value, report: &mut Report) -> Result<()> {
    if let Some(mask) = public::Sanitize::new(report)? {
        mask.document(&mut env);
    }
    super::env::rows(&env)?;
    let dir = root.join("environments");
    match fs::create_dir(&dir) {
        Ok(()) => (),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            let meta = fs::symlink_metadata(&dir).map_err(disk)?;
            if !meta.is_dir() || files::is_link(&meta) {
                return Err(files::INVALID_TARGET.into());
            }
        }
        Err(e) => return Err(disk(e)),
    }
    let (name, path) = portable_name(&dir, string(&env, "name"), ".json", report)?;
    if fs::read_dir(&dir)
        .map_err(disk)?
        .try_fold(0usize, |n, entry| {
            let entry = entry?;
            Ok::<_, std::io::Error>(
                n + usize::from(entry.path().extension().is_some_and(|x| x == "json")),
            )
        })
        .map_err(disk)?
        >= 256
    {
        return Err(LIMIT.into());
    }
    env["format"] = 1.into();
    env["name"] = name.into();
    files::write_json(&path, &env, false)?;
    report.environments += 1;
    Ok(())
}

fn materialize(dir: &Path, mut plan: Plan, report: &mut Report) -> Result<PathBuf> {
    if let Some(mask) = public::Sanitize::new(report)? {
        mask.document(&mut plan.meta);
        mask.nodes(&mut plan.items);
        for env in &mut plan.environments {
            mask.document(env);
        }
    }
    let parent = files::canonical_root(dir)?;
    for ancestor in parent.ancestors() {
        if files::nested_collection(ancestor)? {
            return Err(files::INVALID_TARGET.into());
        }
    }
    let (name, path) = portable_name(&parent, string(&plan.meta, "name"), "", report)?;
    let stage = tempfile::tempdir_in(&parent).map_err(disk)?;
    let mut meta = plan.meta;
    super::env::rows(&meta)?;
    meta["name"] = name.into();
    meta["format"] = 1.into();
    meta["id"] = uuid::Uuid::new_v4().to_string().into();
    files::write_json(&stage.path().join("collection.json"), &meta, false)?;
    save_nodes(stage.path(), plan.items, 0, &meta["auth"], report)?;
    for env in plan.environments {
        save_env(stage.path(), env, report)?;
    }
    mutations::rename_new(stage.path(), &path)?;
    Ok(path)
}

fn parse(text: &str) -> Result<Value> {
    if text.len() > MAX_BYTES {
        return Err(LIMIT.into());
    }
    let text = text.trim_start_matches('\u{feff}');
    if let Ok(value) = serde_json::from_str(text) {
        return Ok(value);
    }
    yaml_serde::from_str(text).map_err(|_| INVALID.into())
}

#[tauri::command]
pub async fn api_exchange_import(
    app: AppHandle,
    text: String,
    directory: Option<String>,
    root: Option<String>,
    source_url: Option<String>,
    bruno_directory: Option<String>,
) -> Result<Report> {
    let text = Zeroizing::new(text);
    super::commands::with_collection_state(app, move |state| {
        let store = &state.store;
        let mut report = Report::default();
        if let Some(source) = bruno_directory {
            let plan = bruno::read(Path::new(&source), &mut report)?;
            let target = super::commands::collection_parent(state, directory.as_deref())?;
            let path = materialize(&target, plan, &mut report)?;
            report.root = register(store, path_text(&path)?)?;
            return Ok(report);
        }
        let xml = text
            .trim_start_matches('\u{feff}')
            .trim_start()
            .starts_with('<');
        let doc = if xml { Value::Null } else { parse(&text)? };
        if doc["_postman_variable_scope"] == "environment"
            || (doc["values"].is_array() && doc["name"].is_string() && doc["item"].is_null())
        {
            let root = registered(store, root.as_deref().ok_or(files::INVALID_TARGET)?)?;
            collection::identity(&root)?;
            save_env(&root, postman::environment(&doc, &mut report)?, &mut report)?;
            report.root = path_text(&root)?.to_owned();
        } else {
            let plan = if xml {
                wsdl::convert(&text, source_url.as_deref(), &mut report)?
            } else if doc.get("openapi").is_some() || doc.get("swagger").is_some() {
                openapi::convert(&doc, source_url.as_deref(), &mut report)?
            } else if doc.get("log").is_some() {
                archives::har(&doc, &mut report)?
            } else if doc.get("__export_format").is_some() {
                archives::insomnia(&doc, &mut report)?
            } else {
                postman::collection(&doc, &mut report)?
            };
            let path = materialize(
                &super::commands::collection_parent(state, directory.as_deref())?,
                plan,
                &mut report,
            )?;
            report.root = register(store, path_text(&path)?)?;
        }
        Ok(report)
    })
    .await
}

#[tauri::command]
pub async fn api_exchange_export(app: AppHandle, root: String) -> Result<String> {
    with_collections(app, move |store| {
        export::collection(&registered(store, &root)?)
    })
    .await
}

#[tauri::command]
pub async fn api_exchange_import_curl(
    app: AppHandle,
    directory: Option<String>,
    document: Value,
) -> Result<Report> {
    super::commands::with_collection_state(app, move |state| {
        let store = &state.store;
        let mut report = Report::default();
        let node = curl::request(&document, &mut report)?;
        let plan = Plan {
            meta: json!({"name":"curl"}),
            items: vec![node],
            environments: vec![],
        };
        let path = materialize(
            &super::commands::collection_parent(state, directory.as_deref())?,
            plan,
            &mut report,
        )?;
        report.root = register(store, path_text(&path)?)?;
        Ok(report)
    })
    .await
}
