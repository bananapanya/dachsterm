//! A second import changes only fields owned by the specification. Match operations across
//! user renames and hold on to local paths, examples, settings, variable values and checks.
use super::*;
use crate::api::model::{ItemKind, TreeItem};
use std::collections::{BTreeMap, BTreeSet};
use writes::{Writes, content};
mod envelope;
mod writes;

const CONFLICT: Msg = Msg::NATIVE_API_COLLECTION_FILE_CONFLICT;

#[derive(Serialize)]
pub struct Change {
    kind: &'static str,
    path: String,
}
#[derive(Serialize)]
pub struct Preview {
    revision: String,
    changes: Vec<Change>,
    issues: Vec<Issue>,
}

fn key(doc: &Value) -> String {
    if let Some(s) = doc["operationId"].as_str().filter(|s| !s.is_empty()) {
        return format!("id:{s}");
    }
    let path = public::split_url(string(doc, "url")).0;
    let path = doc["specPath"].as_str().unwrap_or(path);
    format!("{} {path}", string(doc, "method"))
}
fn paths(items: &[TreeItem], out: &mut Vec<String>) -> Result<()> {
    for i in items {
        if i.error.is_some() {
            return Err(INVALID.into());
        }
        if i.kind == ItemKind::Request {
            out.push(i.path.clone());
        } else {
            paths(&i.children, out)?;
        }
    }
    Ok(())
}
fn copy_values(old: &Value, new: &Value, headers: bool, owned: &Value) -> Vec<Value> {
    let mut existing: Vec<_> = rows(old).collect();
    let mut merged = vec![];
    for row in rows(new) {
        let mut next = row.clone();
        let name = string(row, "name");
        if let Some(index) = existing.iter().position(|r| {
            if headers {
                string(r, "name").eq_ignore_ascii_case(name)
            } else {
                r["name"] == name
            }
        }) {
            let local = existing.remove(index);
            for k in ["value", "enabled"] {
                if let Some(v) = local.get(k) {
                    next[k] = v.clone();
                }
            }
        }
        merged.push(next);
    }
    if headers {
        merged.extend(
            existing
                .into_iter()
                .filter(|r| {
                    !rows(owned).any(|h| {
                        h.as_str()
                            .is_some_and(|s| s.eq_ignore_ascii_case(string(r, "name")))
                    })
                })
                .cloned(),
        );
    }
    merged
}
fn merge(old: &Value, new: &Value) -> Value {
    let mut next = old.clone();
    let params = copy_values(&old["params"], &new["params"], false, &Value::Null);
    let base = public::split_url(string(new, "url")).0;
    let query = public::query_string(&params);
    next["url"] = if query.is_empty() {
        base.into()
    } else {
        format!("{base}?{query}").into()
    };
    if old.get("params").is_some() || new.get("params").is_some() {
        next["params"] = params.into();
    }
    if old.get("headers").is_some() || new.get("headers").is_some() {
        next["headers"] =
            copy_values(&old["headers"], &new["headers"], true, &old["specHeaders"]).into();
    }
    let mut path_params = new["pathParams"].clone();
    if let Some(vars) = path_params.as_object_mut() {
        for (k, v) in vars {
            if let Some(prev) = old["pathParams"].get(k) {
                *v = prev.clone();
            }
        }
    }
    if path_params.is_null() {
        next.as_object_mut().unwrap().remove("pathParams");
    } else {
        next["pathParams"] = path_params;
    }
    for k in [
        "method",
        "operationId",
        "specKind",
        "specPath",
        "specHeaders",
        "responseSchemas",
    ] {
        if let Some(v) = new.get(k) {
            next[k] = v.clone();
        }
    }
    if let Some(soap) = new["soap"].as_object() {
        next["url"] = new["url"].clone();
        if !next["soap"].is_object() {
            next["soap"] = json!({});
        }
        for k in ["version", "action", "operation"] {
            if let Some(v) = soap.get(k) {
                next["soap"][k] = v.clone();
            }
        }
        if let Some(headers) = next["headers"].as_array_mut() {
            for h in headers {
                let k = string(h, "name");
                if matches!(
                    k.to_ascii_lowercase().as_str(),
                    "soapaction" | "content-type"
                ) && let Some(spec) =
                    rows(&new["headers"]).find(|v| string(v, "name").eq_ignore_ascii_case(k))
                {
                    h["value"] = spec["value"].clone();
                }
            }
        }
    }
    if let Some(body) = next.get_mut("body").and_then(Value::as_object_mut) {
        body.remove("schema");
        if let Some(schema) = new["body"].get("schema") {
            body.insert("schema".into(), schema.clone());
        }
    } else if let Some(body) = new.get("body").filter(|b| b.get("file").is_none()) {
        next["body"] = body.clone();
    }
    if let Some(o) = next.as_object_mut() {
        o.remove("specRemoved");
    }
    next
}
fn metadata_bytes(doc: &Value) -> Result<Vec<u8>> {
    let mut data = serde_json::to_vec_pretty(doc).map_err(|_| INVALID)?;
    data.push(b'\n');
    files::decode_json(&data)?;
    Ok(data)
}
fn old_body_key(doc: &Value) -> String {
    let path = public::split_url(string(doc, "url")).0;
    format!("{} {path}", string(doc, "method"))
}
fn unique(writes: &Writes, root: &Path, original: &str, suffix: &str) -> Result<String> {
    let stem = original.strip_suffix(suffix).ok_or(INVALID)?;
    for n in 1..=collection::MAX_ENTRIES {
        let path = if n == 1 {
            original.into()
        } else {
            format!("{stem} ({n}){suffix}")
        };
        if writes.unused(root, &path)? {
            return Ok(path);
        }
    }
    Err(LIMIT.into())
}
fn added(
    writes: &mut Writes,
    root: &Path,
    fresh: &Path,
    relative: &str,
    mut doc: Value,
) -> Result<String> {
    let dest = unique(writes, root, relative, ".req.json")?;
    let (parent, _) = dest.rsplit_once('/').unwrap_or(("", &dest));
    writes.folder(root, parent)?;
    let (_, auth) = request::inherited(root, &root.join(&dest))?;
    request::check_secrets(&doc, &auth)?;
    let source = fresh.join(relative);
    if let Some(body) = files::body_path(&source, &doc)? {
        let filename = string(&doc["body"], "file");
        let path = if parent.is_empty() {
            filename.into()
        } else {
            format!("{parent}/{filename}")
        };
        let ext = filename.rfind('.').map_or("", |p| &filename[p..]);
        let side = unique(writes, root, &path, ext)?;
        doc["body"]["file"] = side.rsplit('/').next().ok_or(INVALID)?.into();
        writes.patch(&side, None, content(&body)?.ok_or(INVALID)?)?;
    }
    writes.patch(&dest, None, metadata_bytes(&doc)?)?;
    Ok(dest)
}
fn prepare(root: &Path, fresh: &Path, kind: &str) -> Result<(Vec<Change>, Writes)> {
    let mut local = vec![];
    paths(&collection::tree(root)?.items, &mut local)?;
    let mut catalog = BTreeMap::new();
    let mut legacy = BTreeMap::new();
    for path in local {
        let doc = files::read_json(&files::resolve(root, &path)?)?;
        let old_format =
            doc.get("specKind").is_none() && doc.get("operationId").is_some() && kind == "openapi";
        if doc["specKind"] != kind && !old_format {
            continue;
        }
        // Duplicate and Save As copy the spec identity with the request. The first one in tree
        // order stays the spec's request; a later copy is the person's own and is left alone.
        let id = key(&doc);
        if catalog.contains_key(&id) {
            continue;
        }
        if old_format && doc["operationId"].as_str().unwrap_or("").is_empty() {
            legacy
                .entry(old_body_key(&doc))
                .or_insert_with(|| path.clone());
        }
        catalog.insert(id, path);
    }
    let mut incoming = vec![];
    paths(&collection::tree(fresh)?.items, &mut incoming)?;
    let mut seen = BTreeSet::new();
    let mut matched = BTreeSet::new();
    let mut changes = vec![];
    let mut writes = Writes::new();
    for path in incoming {
        let new = files::read_json(&files::resolve(fresh, &path)?)?;
        let id = key(&new);
        if !seen.insert(id.clone()) {
            return Err(INVALID.into());
        }
        let existing = catalog.get(&id).or_else(|| legacy.get(&old_body_key(&new)));
        if let Some(relative) = existing {
            if !matched.insert(relative.clone()) {
                return Err(INVALID.into());
            }
            let old = content(&files::resolve(root, relative)?)?.ok_or(INVALID)?;
            let doc = files::decode_json(&old)?;
            let mut merged = merge(&doc, &new);
            envelope::migrate(&mut writes, root, relative, &doc, &mut merged)?;
            if doc != merged {
                let (_, auth) = request::inherited(root, &root.join(relative))?;
                request::check_secrets(&merged, &auth)?;
                writes.patch(relative, Some(old), metadata_bytes(&merged)?)?;
                changes.push(Change {
                    kind: "update",
                    path: relative.clone(),
                });
            }
        } else {
            let added = added(&mut writes, root, fresh, &path, new)?;
            changes.push(Change {
                kind: "add",
                path: added,
            });
        }
    }
    for path in catalog.into_values().filter(|p| !matched.contains(p)) {
        let old = content(&files::resolve(root, &path)?)?.ok_or(INVALID)?;
        let mut doc = files::decode_json(&old)?;
        if doc["specRemoved"] != true {
            doc["specRemoved"] = true.into();
            writes.patch(&path, Some(old), metadata_bytes(&doc)?)?;
            changes.push(Change {
                kind: "missing",
                path,
            });
        }
    }
    Ok((changes, writes))
}

fn run(
    root: &Path,
    plan: Plan,
    kind: &str,
    mut report: Report,
    confirmed: Option<&str>,
) -> Result<Preview> {
    // Stage the vendor-generated names and sidecars outside the user's collection. Preview
    // derives exactly the paths and bytes that Apply will verify against the current disk.
    let stage = tempfile::tempdir().map_err(disk)?;
    let fresh = materialize(stage.path(), plan, &mut report)?;
    let (changes, writes) = prepare(root, &fresh, kind)?;
    let revision = writes.revision(&collection::identity(root)?.0);
    if let Some(expected) = confirmed {
        if revision != expected {
            return Err(CONFLICT.into());
        }
        writes.commit(root)?;
    }
    Ok(Preview {
        revision,
        changes,
        issues: report.issues,
    })
}

#[tauri::command]
pub async fn api_exchange_reimport(
    app: AppHandle,
    root: String,
    text: String,
    source_url: Option<String>,
    revision: Option<String>,
) -> Result<Preview> {
    let text = Zeroizing::new(text);
    with_collections(app, move |store| {
        let root = registered(store, &root)?;
        let mut report = Report::default();
        let (kind, plan) = if text
            .trim_start_matches('\u{feff}')
            .trim_start()
            .starts_with('<')
        {
            (
                "wsdl",
                wsdl::convert(&text, source_url.as_deref(), &mut report)?,
            )
        } else {
            (
                "openapi",
                openapi::convert(&parse(&text)?, source_url.as_deref(), &mut report)?,
            )
        };
        run(&root, plan, kind, report, revision.as_deref())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(path: &str, include_obsolete: bool) -> Value {
        let mut paths = json!({});
        paths[path] = json!({"post":{"operationId":"publish","summary":"Publish","parameters":[{"in":"query","name":"size","schema":{"type":"integer","default":3}}],"requestBody":{"content":{"application/json":{"schema":{"type":"object","properties":{"name":{"type":"string"}}}}}}}});
        if include_obsolete {
            paths["/old"] = json!({"get":{"operationId":"old"}});
        } else {
            paths["/new"] = json!({"put":{"operationId":"new","tags":["Fresh"]}});
        }
        json!({"openapi":"3.0.3","info":{"title":"Test","version":"1"},"paths":paths})
    }
    fn spec(doc: &Value) -> Plan {
        openapi::convert(doc, None, &mut Report::default()).unwrap()
    }

    #[test]
    fn reimport_preserves_edited_fields_checks_revisions_and_marks_disappeared_operations() {
        let dir = tempfile::tempdir().unwrap();
        let root =
            materialize(dir.path(), spec(&input("/a", true)), &mut Report::default()).unwrap();
        let request = root.join("Publish.req.json");
        let mut local = files::read_json(&request).unwrap();
        local["params"][0]["value"] = "12".into();
        local["extract"] = json!([{"source":"status","name":"status"}]);
        local["headers"] = json!([{"name":"X-Local","value":"keep"}]);
        files::write_json(&request, &local, true).unwrap();
        let updated = input("/a/v2", false);
        let preview = run(&root, spec(&updated), "openapi", Report::default(), None).unwrap();
        assert_eq!(preview.changes.len(), 3);
        assert_eq!(files::read_json(&request).unwrap()["url"], local["url"]);
        local["description"] = "after preview".into();
        files::write_json(&request, &local, true).unwrap();
        assert!(
            run(
                &root,
                spec(&updated),
                "openapi",
                Report::default(),
                Some(&preview.revision)
            )
            .is_err()
        );
        let preview = run(&root, spec(&updated), "openapi", Report::default(), None).unwrap();
        run(
            &root,
            spec(&updated),
            "openapi",
            Report::default(),
            Some(&preview.revision),
        )
        .unwrap();
        let saved = files::read_json(&request).unwrap();
        assert_eq!(saved["url"], "{{baseUrl}}/a/v2?size=12");
        assert_eq!(saved["extract"], local["extract"]);
        assert_eq!(
            saved["headers"],
            json!([{"name":"Content-Type","value":"application/json"},{"name":"X-Local","value":"keep"}])
        );
        assert_eq!(saved["description"], "after preview");
        assert!(root.join("Fresh/new.req.json").is_file());
        assert_eq!(
            files::read_json(&root.join("old.req.json")).unwrap()["specRemoved"],
            true
        );
        assert!(
            run(&root, spec(&updated), "openapi", Report::default(), None)
                .unwrap()
                .changes
                .is_empty()
        );
    }

    #[test]
    fn reimport_updates_the_original_and_leaves_its_duplicate_alone() {
        let dir = tempfile::tempdir().unwrap();
        let root =
            materialize(dir.path(), spec(&input("/a", true)), &mut Report::default()).unwrap();
        let original = root.join("Publish.req.json");
        let copy = root.join("Publish copy.req.json");
        let mut duplicate = files::read_json(&original).unwrap();
        duplicate["name"] = "Publish copy".into();
        duplicate["seq"] = 99.into();
        files::write_json(&copy, &duplicate, true).unwrap();
        let updated = input("/a/v2", true);
        let preview = run(&root, spec(&updated), "openapi", Report::default(), None).unwrap();
        assert_eq!(preview.changes.len(), 1);
        assert_eq!(preview.changes[0].path, "Publish.req.json");
        run(
            &root,
            spec(&updated),
            "openapi",
            Report::default(),
            Some(&preview.revision),
        )
        .unwrap();
        assert_eq!(
            files::read_json(&original).unwrap()["url"],
            "{{baseUrl}}/a/v2?size=3"
        );
        assert_eq!(files::read_json(&copy).unwrap(), duplicate);
    }
}
