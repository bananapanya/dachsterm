use super::*;
use regex::Regex;
use std::sync::LazyLock;

pub(super) const SCHEMA: &str =
    "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";

fn variables(doc: &Value, environment: bool, report: &mut Report, loc: &str) -> Result<Vec<Value>> {
    let mut out = Vec::new();
    for var in rows(doc) {
        let name = var["key"]
            .as_str()
            .or_else(|| var["id"].as_str())
            .ok_or(INVALID)?;
        if super::super::env::valid_key(name).is_err()
            || out.iter().any(|row: &Value| row["name"] == name)
        {
            report.warn("variable", loc);
            continue;
        }
        let secret = string(var, "type") == "secret" || public::private(name);
        let mut v = json!({"name":name, "description":description(&var["description"]), "enabled":var["enabled"] != false && var["disabled"] != true});
        let value = value_text(&var["value"]);
        if secret && environment {
            v["secret"] = true.into();
            if !value.is_empty() {
                public::exclude(&value, report, loc);
            }
        } else {
            v["value"] = public::field(name, &value, secret, report, loc).into();
        }
        out.push(v);
    }
    Ok(out)
}

pub(super) fn environment(doc: &Value, report: &mut Report) -> Result<Value> {
    if !doc["values"].is_array() {
        return Err(INVALID.into());
    }
    Ok(
        json!({"name":doc["name"].as_str().ok_or(INVALID)?, "production":false,
        "variables":variables(&doc["values"],true,report,"values")?}),
    )
}

fn auth(auth: &Value, report: &mut Report, loc: &str) -> Value {
    let kind = string(auth, "type");
    let fields = &auth[kind];
    let get = |key: &str| {
        fields
            .get(key)
            .map(value_text)
            .or_else(|| {
                rows(fields)
                    .find(|v| v["key"] == key)
                    .map(|v| value_text(&v["value"]))
            })
            .unwrap_or_default()
    };
    match kind {
        "" | "inherit" => json!({"type":"inherit"}),
        "noauth" => json!({"type":"none"}),
        "basic" | "digest" => {
            json!({"type":kind,"username":get("username"),"password":public::field("password",&get("password"),true,report,loc)})
        }
        "oauth2" => {
            let secret = public::field("clientSecret", &get("clientSecret"), true, report, loc);
            let password = public::field("password", &get("password"), true, report, loc);
            for k in ["accessToken", "refreshToken"] {
                public::field(k, &get(k), true, report, loc);
            }
            let grant = match get("grant_type").as_str() {
                "client_credentials" => "clientCredentials",
                "password" | "password_credentials" => "password",
                _ => {
                    report.warn("auth", loc);
                    return json!({"type":"none"});
                }
            };
            if get("addTokenTo") == "queryParams" || get("client_authentication") == "body" {
                report.warn("auth", loc);
            }
            json!({"type":"oauth2","grant":grant,"tokenUrl":public::address(&get("accessTokenUrl"),None,"",report,loc),"clientId":get("clientId"),"scope":get("scope"),"username":get("username"),"resourcePassword":password,"secret":secret})
        }
        "bearer" => {
            json!({"type":"bearer","token":public::field("token",&get("token"),true,report,loc)})
        }
        "apikey" => {
            json!({"type":"apiKey","name":get("key"),"location":if get("in")=="query" {"query"} else {"header"},"value":public::field("value",&get("value"),true,report,loc)})
        }
        _ => {
            report.warn("auth", loc);
            json!({"type":"none"})
        }
    }
}

fn fields(source: &Value, custom: &str, report: &mut Report, loc: &str) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(block) = source.as_str() {
        for line in block.lines().filter(|s| !s.trim().is_empty()) {
            if let Some((name, v)) = line.split_once(':') {
                let name = name.trim();
                out.push(json!({"name":name,"value":public::field(name,v.trim(),name.eq_ignore_ascii_case(custom),report,loc)}));
            } else {
                report.warn("parameter", loc);
            }
        }
    }
    for r in rows(source) {
        let Some(name) = r["key"].as_str() else {
            report.warn("parameter", loc);
            continue;
        };
        out.push(json!({"name":name,"value":public::field(name,&value_text(&r["value"]),name.eq_ignore_ascii_case(custom),report,loc),
            "enabled":r["disabled"] != true,"description":description(&r["description"])}));
    }
    out
}

fn body(raw: &Value, headers: &[Value], custom: &str, report: &mut Report, loc: &str) -> Value {
    if raw["disabled"] == true {
        return json!({"type":"none"});
    }
    match string(raw, "mode") {
        "" => json!({"type":"none"}),
        "raw" => {
            let mime = headers
                .iter()
                .find(|r| string(r, "name").eq_ignore_ascii_case("content-type"))
                .map_or("", |r| string(r, "value"));
            let text = string(raw, "raw");
            let kind = match string(&raw["options"]["raw"], "language") {
                "json" => "json",
                "xml" => "xml",
                _ if mime.contains("json") || serde_json::from_str::<Value>(text).is_ok() => "json",
                _ if mime.contains("xml") => "xml",
                _ => "text",
            };
            json!({"type":kind,"text":public::raw_body(text,report,loc)})
        }
        mode @ ("urlencoded" | "formdata") => {
            let mut result = vec![];
            for row in rows(&raw[mode]) {
                let name = string(row, "key");
                let mut v = json!({"name":name,"enabled": row["disabled"] != true,"value":public::field(name,&value_text(&row["value"]),name.eq_ignore_ascii_case(custom),report,loc)});
                if row["type"] == "file" {
                    let src = row["src"].as_str().or_else(|| {
                        row["src"]
                            .as_array()
                            .filter(|a| a.len() == 1)?
                            .first()?
                            .as_str()
                    });
                    let file = src.and_then(public::attachment);
                    v["file"] = file.unwrap_or("").into();
                    if file.is_none() {
                        v["enabled"] = false.into();
                        report.warn("body", loc);
                    }
                }
                result.push(v);
            }
            json!({"type":if mode=="urlencoded" {"form"} else {"multipart"},"rows":result})
        }
        "file" => {
            let file = raw["file"]["src"].as_str().and_then(public::attachment);
            if file.is_none() {
                report.warn("body", loc);
            }
            json!({"type":"binary","source":file.unwrap_or("")})
        }
        _ => {
            report.warn("body", loc);
            json!({"type":"none"})
        }
    }
}

static EXTRACT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^\s*pm\.environment\.set\(\s*['"]([A-Za-z_][\w.-]*)['"]\s*,\s*pm\.response\.json\(\)((?:\.[A-Za-z_][\w]*)+)\s*\)\s*;?\s*$"#).unwrap()
});
fn scripts(events: &[&Value], report: &mut Report, loc: &str) -> (String, Vec<Value>) {
    let mut docs = String::new();
    let mut extracts = Vec::new();
    for (idx, event) in events.iter().enumerate() {
        let script = &event["script"]["exec"];
        let text = script.as_str().map(str::to_owned).unwrap_or_else(|| {
            rows(script)
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join("\n")
        });
        if text.trim().is_empty() {
            continue;
        }
        let mut kept = false;
        // A matching line inside an if/loop/callback must not become unconditional.
        let flat = text.lines().map(str::trim).all(|line| {
            line.is_empty()
                || line.starts_with("//")
                || EXTRACT.is_match(line)
                || line.starts_with("console.log(")
                    && line.ends_with(");")
                    && !line.contains(['{', '}'])
        });
        for line in text.lines().filter(|s| !s.trim().is_empty()) {
            if flat
                && event["listen"] == "test"
                && let Some(m) = EXTRACT.captures(line)
            {
                extracts.push(json!({"source":"jsonPath","expression":format!("{}{}","$",&m[2]),"name":&m[1],"scope":"environment"}));
            } else {
                kept = true;
            }
        }
        if kept {
            report.warn("script", &format!("{loc}/event/{idx}"));
            docs.push_str(&public::script(&text, report, loc));
        }
    }
    (docs, extracts)
}

fn request(
    node: &Value,
    inherited: &Value,
    events: &[&Value],
    report: &mut Report,
    loc: &str,
) -> Result<Value> {
    let r = &node["request"];
    let name = node["name"].as_str().ok_or(INVALID)?;
    let method = r["method"].as_str().unwrap_or("GET");
    if method.is_empty() || method.len() > 64 || !method.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(INVALID.into());
    }
    let a = auth(&r["auth"], report, loc);
    let effective = if a["type"] == "inherit" {
        inherited
    } else {
        &a
    };
    let custom = if effective["type"] == "apiKey" {
        string(effective, "name")
    } else {
        ""
    };
    let u = &r["url"];
    let addr = if let Some(s) = r
        .as_str()
        .or_else(|| u.as_str())
        .or_else(|| u["raw"].as_str())
    {
        s.to_owned()
    } else {
        let join = |v: &Value, sep: &str| {
            v.as_str().map(str::to_owned).unwrap_or_else(|| {
                rows(v)
                    .map(|v| v.as_str().or_else(|| v["value"].as_str()).unwrap_or(""))
                    .collect::<Vec<_>>()
                    .join(sep)
            })
        };
        let mut base = String::new();
        if let Some(protocol) = u["protocol"].as_str() {
            base = format!("{protocol}://");
        }
        base += &join(&u["host"], ".");
        if let Some(port) = u["port"].as_str() {
            base.push(':');
            base += port;
        }
        let path = join(&u["path"], "/");
        if !path.is_empty() {
            base.push('/');
            base += &path;
        }
        if let Some(hash) = u["hash"].as_str() {
            base.push('#');
            base += hash;
        }
        base
    };
    let params = fields(&u["query"], custom, report, loc);
    let url = public::address(
        &addr,
        u["query"].is_array().then_some(params.as_slice()),
        custom,
        report,
        loc,
    );
    let mut path_vars = json!({});
    for row in fields(&u["variable"], custom, report, loc) {
        path_vars[string(&row, "name")] = row["value"].clone();
    }
    let headers = fields(&r["header"], custom, report, loc);
    let body = body(&r["body"], &headers, custom, report, loc);
    let (script_doc, extracts) = scripts(events, report, loc);
    let examples: Vec<_> = rows(&node["response"]).filter_map(|e| {
        let Some(status) = e["code"].as_u64() else {report.warn("example",loc);return None};
        Some(json!({"status":status,"name":string(e,"name"),"headers":fields(&e["header"],custom,report,loc),"body":public::raw_body(string(e,"body"),report,loc)}))
    }).collect();
    Ok(
        json!({"name":name,"method":method,"url":url,"params":params,"headers":headers,"pathParams":path_vars,
        "body":body,"auth":a,"description":format!("{}{}",description(&r["description"]),script_doc),
        "examples":examples,"extract":extracts, "variables":variables(&node["variable"],false,report,loc)?}),
    )
}

struct ImportBudget {
    entries: usize,
    bytes: usize,
}

fn items<'a>(
    list: &'a Value,
    inherited: &Value,
    events: &[&'a Value],
    loc: &str,
    depth: usize,
    report: &mut Report,
    budget: &mut ImportBudget,
) -> Result<Vec<Node>> {
    if depth > collection::MAX_DEPTH {
        return Err(LIMIT.into());
    }
    let mut out = vec![];
    for (idx, item) in list.as_array().ok_or(INVALID)?.iter().enumerate() {
        budget.entries += 1;
        if budget.entries > collection::MAX_ENTRIES {
            return Err(LIMIT.into());
        }
        let loc = format!("{loc}/item/{idx}");
        let all_events: Vec<_> = events.iter().copied().chain(rows(&item["event"])).collect();
        if all_events.len() > 256 {
            return Err(LIMIT.into());
        }
        if let Some(children) = item.get("item") {
            let a = auth(&item["auth"], report, &loc);
            let effective = if a["type"] == "inherit" {
                inherited
            } else {
                &a
            };
            let children = items(
                children,
                effective,
                &all_events,
                &loc,
                depth + 1,
                report,
                budget,
            )?;
            out.push(Node { meta: json!({"name":item["name"].as_str().ok_or(INVALID)?,"auth":a,"description":description(&item["description"]),"variables":variables(&item["variable"],false,report,&loc)?}), children:Some(children) });
        } else if item["request"].is_object() || item["request"].is_string() {
            let meta = request(item, inherited, &all_events, report, &loc)?;
            budget.bytes = budget
                .bytes
                .checked_sub(serde_json::to_vec(&meta).map_err(|_| INVALID)?.len())
                .ok_or(LIMIT)?;
            out.push(Node {
                meta,
                children: None,
            });
        } else {
            report.warn("item", &loc);
        }
    }
    Ok(out)
}

pub(super) fn collection(doc: &Value, report: &mut Report) -> Result<Plan> {
    let schema = string(&doc["info"], "schema");
    if !(schema.ends_with("/v2.0.0/collection.json") || schema.ends_with("/v2.1.0/collection.json"))
    {
        return Err(INVALID.into());
    }
    let a = auth(&doc["auth"], report, "auth");
    let events = rows(&doc["event"]).collect::<Vec<_>>();
    let mut budget = ImportBudget {
        entries: 0,
        bytes: MAX_BYTES * 2,
    };
    let items = items(&doc["item"], &a, &events, "", 0, report, &mut budget)?;
    Ok(Plan {
        meta: json!({"name":doc["info"]["name"].as_str().ok_or(INVALID)?,"auth":a,"description":description(&doc["info"]["description"]),"variables":variables(&doc["variable"],false,report,"variable")?}),
        items,
        environments: vec![],
    })
}
