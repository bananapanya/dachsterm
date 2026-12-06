use super::*;
use std::collections::BTreeSet;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Global,
    Environment,
    Collection,
    Folder,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn api_variable_save(
    app: AppHandle,
    root: String,
    path: String,
    revision: String,
    scope: Scope,
    environment: Option<String>,
    production: Option<bool>,
    origin: Option<String>,
    variables: Value,
) -> Result<()> {
    with_collection_state(app, move |state| {
        let scopes = Scopes::new(&registered(&state.store, &root)?, &state.directory)?;
        if scopes.snapshot(&path)?["revision"] != revision {
            return Err(Msg::NATIVE_API_ENV_CHANGED.into());
        }
        let entries = rows(&json!({"variables":variables}))?;
        let shared: Vec<_> = entries.iter().filter(|r| r["secret"] != true).collect();
        super::super::request::check_secrets(&json!({"url":"","variables":shared}), &Value::Null)?;
        match scope {
            Scope::Environment => {
                let name = environment.as_deref().ok_or(INVALID)?;
                update_environment(&scopes, name, entries, production, origin)
            }
            _ => {
                if entries
                    .iter()
                    .any(|r| r["secret"] == true || r.get("personal").is_some())
                {
                    return Err(INVALID.into());
                }
                let file = match scope {
                    Scope::Global => scopes.global.clone(),
                    Scope::Collection => scopes.folder("")?,
                    Scope::Folder if !path.is_empty() => scopes.folder(&path)?,
                    _ => return Err(INVALID.into()),
                };
                let mut doc = optional_file(&file)?;
                if matches!(scope, Scope::Collection)
                    && let Some(value) = origin
                {
                    doc["origin"] = json!(value);
                }
                doc["variables"] = json!(merge_rows(&doc, entries)?);
                files::write_json(&file, &doc, true)
            }
        }
    })
    .await
}

// Keep extension fields on an edited row. Editor-only fields can never enter shared files.
fn merge_rows(doc: &Value, entries: Vec<Value>) -> Result<Vec<Value>> {
    let mut old: BTreeMap<String, Value> = rows(doc)?
        .into_iter()
        .map(|r| (r["name"].as_str().unwrap().into(), r))
        .collect();
    entries
        .into_iter()
        .map(|r| {
            let mut row = old
                .remove(r["name"].as_str().ok_or(INVALID)?)
                .unwrap_or(json!({}));
            let obj = row.as_object_mut().ok_or(INVALID)?;
            for key in [
                "name",
                "description",
                "enabled",
                "secret",
                "value",
                "personal",
                "hasSecret",
            ] {
                obj.remove(key);
                if !matches!(key, "personal" | "hasSecret")
                    && let Some(value) = r.get(key)
                {
                    obj.insert(key.into(), value.clone());
                }
            }
            Ok(row)
        })
        .collect()
}

pub(super) fn update_environment(
    scopes: &Scopes,
    name: &str,
    entries: Vec<Value>,
    production: Option<bool>,
    origin: Option<String>,
) -> Result<()> {
    let file = scopes.env_path(name, true)?;
    let mut doc = optional_file(&file)?;
    if doc.get("name").is_some_and(|n| n != name) {
        return Err(INVALID.into());
    }
    let locals_path = scopes.private.join("variables.json");
    let locals = scopes.locals()?;
    let previous = &locals["environments"][name];
    let mut next = locals.clone();
    next["environments"][name] = json!({});
    let pending = &mut next["environments"][name];
    let mut replacements = Vec::new();
    let mut keep = BTreeSet::new();
    let mut public = Vec::new();
    for mut row in entries {
        let key = row["name"].as_str().ok_or(INVALID)?.to_owned();
        if row["secret"] == true {
            if row.get("personal").is_some() {
                return Err(INVALID.into());
            }
            let new_value = row.as_object_mut().ok_or(INVALID)?.remove("value");
            if let Some(value) = new_value {
                let Value::String(value) = value else {
                    return Err(INVALID.into());
                };
                replacements.push((scopes.credential(name, &key), Zeroizing::new(value)));
                pending[&key] = json!({"secret":true,"version":uuid::Uuid::new_v4().to_string()});
            } else if previous[&key]["secret"] == true {
                pending[&key] = previous[&key].clone();
            }
            keep.insert(key);
        } else if let Some(value) = row["personal"].as_str() {
            pending[&key] = json!({"personal":value});
            if previous[&key]["extracted"] == true && previous[&key]["personal"] == value {
                pending[&key]["extracted"] = json!(true);
            }
        }
        public.push(row);
    }
    doc["variables"] = json!(merge_rows(&doc, public)?);
    doc["name"] = json!(name);
    if let Some(flag) = production {
        doc["production"] = json!(flag);
    }
    if let Some(value) = origin {
        doc["origin"] = json!(value);
    }
    let mut undo = Vec::new();
    let result = (|| {
        for (key, value) in replacements {
            let prior = credentials::get_optional(&key)?;
            credentials::set(&key, &value)?;
            undo.push((key, prior));
        }
        if next != locals {
            files::write_json(&locals_path, &next, true)?;
        }
        if let Err(e) = files::write_json(&file, &doc, true) {
            if next != locals {
                files::write_json(&locals_path, &locals, true)?;
            }
            return Err(e);
        }
        Ok(())
    })();
    if let Err(e) = result {
        for (key, prior) in undo.into_iter().rev() {
            match prior {
                Some(s) => credentials::set(&key, &s)?,
                None => credentials::delete(&key)?,
            }
        }
        return Err(e);
    }
    if let Some(entries) = previous.as_object() {
        for (key, item) in entries {
            if item["secret"] == true && !keep.contains(key) {
                credentials::delete(&scopes.credential(name, key))?;
            }
        }
    }
    Ok(())
}

pub(super) fn extracted(
    scopes: &Scopes,
    environment: &str,
    name: &str,
    value: &str,
    secret: bool,
) -> Result<()> {
    // A newly extracted value may be a token even when its name is innocuous.
    let doc = scopes.environment(environment)?;
    let locals = scopes.locals()?;
    let mut entries = rows(&doc)?;
    for row in &mut entries {
        let key = row["name"].as_str().ok_or(INVALID)?;
        if let Some(personal) = locals["environments"][environment][key]["personal"].as_str() {
            row["personal"] = json!(personal);
        }
    }
    if let Some(row) = entries.iter_mut().find(|r| r["name"] == name) {
        if secret || row["secret"] == true || super::super::request::sensitive_name(name) {
            row.as_object_mut().ok_or(INVALID)?.remove("personal");
            row["secret"] = json!(true);
            row["value"] = json!(value);
        } else {
            let mut locals = locals;
            locals["environments"][environment][name] = json!({"personal":value,"extracted":true});
            return files::write_json(&scopes.private.join("variables.json"), &locals, true);
        }
    } else {
        entries.push(json!({"name":name,"secret":true,"value":value}));
    }
    update_environment(scopes, environment, entries, None, None)
}
