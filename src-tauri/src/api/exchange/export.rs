use super::*;
use crate::api::model::{ItemKind, TreeItem};

fn auth(v: &Value, report: &mut Report) -> Option<Value> {
    let mut safe = |field: &str| {
        let val = v
            .get(field)
            .or_else(|| v.get("secret"))
            .and_then(Value::as_str)
            .unwrap_or("");
        public::field(field, val, true, report, "")
    };
    let attribute = |key: &str, value: String| json!({"key":key,"value":value,"type":"string"});
    match string(v, "type") {
        "" | "inherit" => None,
        kind @ ("basic" | "digest") => Some(
            json!({"type":kind,(kind):[attribute("username",string(v,"username").into()),attribute("password",safe("password"))]}),
        ),
        "oauth2" => {
            let client = safe("secret");
            let password =
                public::field("password", string(v, "resourcePassword"), true, report, "");
            let url = public::address(string(v, "tokenUrl"), None, "", report, "");
            Some(json!({"type":"oauth2","oauth2":[
                attribute("grant_type",if v["grant"]=="password"{"password_credentials"}else{"client_credentials"}.into()),
                attribute("accessTokenUrl",url),attribute("scope",string(v,"scope").into()),
                attribute("clientId",string(v,"clientId").into()),attribute("clientSecret",client),
                attribute("username",string(v,"username").into()),attribute("password",password),attribute("addTokenTo","header".into())
            ]}))
        }
        "bearer" => Some(json!({"type":"bearer","bearer":[attribute("token",safe("token"))]})),
        "apiKey" => Some(
            json!({"type":"apikey","apikey":[attribute("key",string(v,"name").into()),attribute("value",safe("value")),attribute("in",string(v,"location").into())]}),
        ),
        _ => Some(json!({"type":"noauth"})),
    }
}

fn fields(source: &Value, custom: &str, report: &mut Report) -> Vec<Value> {
    rows(source).map(|r|{
        let name=string(r,"name");
        json!({"key":name,"value": public::field(name,string(r,"value"),r["secret"]==true || name.eq_ignore_ascii_case(custom),report,""),
            "description":description(&r["description"]),"disabled":r["enabled"]==false})
    }).collect()
}

fn body(b: &Value, custom: &str, report: &mut Report) -> Option<Value> {
    let mode = string(b, "type");
    Some(match mode {
        "text" | "xml" | "json" => {
            json!({"mode":"raw","raw":public::raw_body(string(b,"text"),report,""),"options":{"raw":{"language":mode}}})
        }
        "form" | "multipart" => {
            let target = if mode == "form" {
                "urlencoded"
            } else {
                "formdata"
            };
            let mut rows_out = fields(&b["rows"], custom, report);
            for (row, src) in rows_out.iter_mut().zip(rows(&b["rows"])) {
                if mode == "multipart" {
                    row["type"] = if src.get("file").is_some() {
                        "file"
                    } else {
                        "text"
                    }
                    .into();
                    if let Some(path) = src["file"].as_str().and_then(public::attachment) {
                        row["src"] = path.into();
                    }
                }
            }
            json!({"mode":target,target:rows_out})
        }
        "binary" => {
            json!({"mode":"file","file":{"src":public::attachment(string(b,"source")).unwrap_or("")}})
        }
        _ => return None,
    })
}

fn variables(v: &Value, report: &mut Report) -> Vec<Value> {
    fields(v, "", report)
        .into_iter()
        .map(|mut r| {
            r["type"] = "string".into();
            r
        })
        .collect()
}

fn request(doc: &Value, inherited: &Value, report: &mut Report) -> Value {
    let a = &doc["auth"];
    let effective = if a.is_null() || a["type"] == "inherit" {
        inherited
    } else {
        a
    };
    let custom = if effective["type"] == "apiKey" {
        string(effective, "name")
    } else {
        ""
    };
    let raw = public::address(string(doc, "url"), None, custom, report, "");
    let path_vars = pairs(&doc["pathParams"])
        .map(|(k, v)| json!({"key":k,"value":public::field(k,&value_text(v),false,report,"")}))
        .collect::<Vec<_>>();
    let mut url = json!({"raw":raw,"variable":path_vars});
    // A URL object needs protocol/host/path for clients that reconstruct its URL.
    let (base, query, hash) = public::split_url(&raw);
    let address = if let Some((p, rest)) = base.split_once("://") {
        url["protocol"] = p.into();
        rest
    } else {
        base
    };
    let (host, path) = address.split_once('/').unwrap_or((address, ""));
    let (host, port) = host
        .rsplit_once(':')
        .filter(|(_, p)| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        .map_or((host, None), |(h, p)| (h, Some(p)));
    url["host"] = json!([host]);
    if let Some(port) = port {
        url["port"] = port.into();
    }
    if !path.is_empty() {
        url["path"] = json!(path.split('/').collect::<Vec<_>>());
    }
    if let Some(hash) = hash {
        url["hash"] = hash.into();
    }
    let mut params = vec![];
    let mut existing = fields(&doc["params"], custom, report);
    for (k, v) in url::form_urlencoded::parse(public::encoded_templates(query).as_bytes()) {
        let i = existing.iter().position(|r| {
            r["disabled"] != true && r["key"] == k.as_ref() && r["value"] == v.as_ref()
        });
        params.push(
            i.map(|i| existing.remove(i))
                .unwrap_or_else(|| json!({"key":k,"value":v})),
        );
    }
    params.extend(existing.into_iter().filter(|r| r["disabled"] == true));
    if !params.is_empty() {
        url["query"] = params.into();
    }
    let mut r = json!({"method":doc["method"],"url":url,"header":fields(&doc["headers"],custom,report),"description":description(&doc["description"])});
    if let Some(a) = auth(a, report) {
        r["auth"] = a;
    }
    if let Some(b) = body(&doc["body"], custom, report) {
        r["body"] = b;
    }
    let response=rows(&doc["examples"]).map(|ex|json!({"name":ex["name"].as_str().unwrap_or("Example"),
        "code":ex["status"],"header":fields(&ex["headers"],custom,report),"body":public::raw_body(string(ex,"body"),report,"")})).collect::<Vec<_>>();
    json!({"name":doc["name"],"request":r,"variable":variables(&doc["variables"],report),"response":response})
}

fn items(
    root: &Path,
    tree: Vec<TreeItem>,
    inherited: &Value,
    budget: &mut usize,
    report: &mut Report,
) -> Result<Vec<Value>> {
    let mut out = vec![];
    for item in tree {
        if item.error.is_some() {
            return Err(files::INVALID_METADATA.into());
        }
        let node = match item.kind {
            ItemKind::Folder => {
                let path = files::resolve(root, &item.path)?.join("folder.json");
                let meta = match fs::symlink_metadata(&path) {
                    Ok(_) => files::read_json(&path)?,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Null,
                    Err(e) => return Err(disk(e)),
                };
                let a = auth(&meta["auth"], report);
                let mut obj = json!({"name":item.name,"description":description(&meta["description"]),"variable":variables(&meta["variables"],report)});
                *budget = budget
                    .checked_sub(serde_json::to_vec(&obj).map_err(|_| INVALID)?.len())
                    .ok_or(LIMIT)?;
                let effective = if a.is_some() {
                    &meta["auth"]
                } else {
                    inherited
                };
                obj["item"] = items(root, item.children, effective, budget, report)?.into();
                if let Some(a) = a {
                    obj["auth"] = a;
                }
                obj
            }
            ItemKind::Request => {
                let snapshot = request::read(root, &item.path)?;
                let mut doc = snapshot.document;
                // The exchange format has no socket request; an HTTP item with no URL would mislead.
                if doc["tcp"].is_object() {
                    continue;
                }
                let mut combined: Vec<_> = snapshot
                    .inherited_headers
                    .into_iter()
                    .filter(|h| {
                        !rows(&doc["headers"]).any(|r| {
                            r["enabled"] != false
                                && string(r, "name").eq_ignore_ascii_case(string(h, "name"))
                        })
                    })
                    .collect();
                combined.extend(rows(&doc["headers"]).cloned());
                doc["headers"] = combined.into();
                let node = request(&doc, inherited, report);
                *budget = budget
                    .checked_sub(serde_json::to_vec(&node).map_err(|_| INVALID)?.len())
                    .ok_or(LIMIT)?;
                node
            }
        };
        out.push(node);
    }
    Ok(out)
}

pub(super) fn collection(root: &Path) -> Result<String> {
    let tree = collection::tree(root)?;
    let meta = files::read_json(&files::resolve(root, "collection.json")?)?;
    let report = &mut Report::default();
    let mut budget = MAX_BYTES;
    let mut out = json!({"info":{"name":tree.name,"_postman_id":tree.id,"schema":postman::SCHEMA,"description":description(&meta["description"])},
        "variable":variables(&meta["variables"],report),"item":items(root,tree.items,&meta["auth"],&mut budget,report)?});
    if let Some(a) = auth(&meta["auth"], report) {
        out["auth"] = a;
    }
    if let Some(mask) = public::Sanitize::new(report)? {
        mask.document(&mut out);
    }
    serde_json::to_string_pretty(&out).map_err(|_| INVALID.into())
}
