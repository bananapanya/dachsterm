use super::*;
use std::collections::{BTreeMap, HashSet};
mod auth;
mod schema;

struct Spec<'a> {
    root: &'a Value,
    source: Option<url::Url>,
    report: &'a mut Report,
    budget: usize,
}

impl<'a> Spec<'a> {
    fn resolve(&mut self, mut value: &'a Value, loc: &str) -> &'a Value {
        let mut seen = HashSet::new();
        while let Some(reference) = value["$ref"].as_str() {
            if seen.len() >= 32 || !seen.insert(reference) {
                self.report.warn("reference", loc);
                return &Value::Null;
            }
            let Some(target) = reference
                .strip_prefix('#')
                .and_then(|p| self.root.pointer(p))
            else {
                self.report.warn("reference", loc);
                return &Value::Null;
            };
            value = target;
        }
        value
    }

    fn base_url(&mut self, server: &Value, loc: &str) -> String {
        let mut raw = server
            .as_str()
            .or_else(|| server["url"].as_str())
            .unwrap_or("/")
            .to_string();
        for (name, var) in pairs(&server["variables"]) {
            raw = raw.replace(&format!("{{{name}}}"), &value_text(&var["default"]));
        }
        let mut address = url::Url::parse(&raw)
            .ok()
            .or_else(|| self.source.as_ref()?.join(&raw).ok())
            .map_or(raw, |u| u.to_string());
        if !address.contains("://") {
            self.report.warn("server", loc);
        }
        address = public::address(&address, None, "", self.report, loc);
        address.trim_end_matches('/').into()
    }

    fn auth(&mut self, req: &Value, loc: &str) -> Value {
        let Some(rules) = req.as_array() else {
            return json!({"type":"inherit"});
        };
        if rules.len() > 1 || rules.iter().any(|r| pairs(r).count() > 1) {
            self.report.warn("security", loc);
        }
        for rule in rules {
            if rule.as_object().is_some_and(|m| m.is_empty()) {
                return json!({"type":"none"});
            }
            for (name, scopes) in pairs(rule) {
                let s = self.root["components"]["securitySchemes"]
                    .get(name)
                    .or_else(|| self.root["securityDefinitions"].get(name));
                let s = self.resolve(s.unwrap_or(&Value::Null), loc);
                let var = format!("{{{{{name}}}}}");
                match (
                    string(s, "type"),
                    string(s, "scheme").to_ascii_lowercase().as_str(),
                ) {
                    ("http", "digest") => {
                        return json!({"type":"digest","username":format!("{{{{{name}_user}}}}"),"password":var});
                    }
                    ("oauth2", _) => {
                        if let Some((grant, _)) = auth::flow(s) {
                            return auth::oauth(name, grant, scopes);
                        }
                        self.report.warn("auth", loc);
                    }
                    ("http", "bearer") => return json!({"type":"bearer","token":var}),
                    ("http", "basic") | ("basic", _) => {
                        return json!({"type":"basic","username":format!("{{{{{name}_user}}}}"),"password":var});
                    }
                    ("apiKey", _) if matches!(string(s, "in"), "header" | "query") => {
                        return json!({"type":"apiKey","name":s["name"],"location":s["in"],"value":var});
                    }
                    _ => {
                        self.report.warn("auth", loc);
                    }
                }
            }
        }
        json!({"type":"none"})
    }

    fn request(
        &mut self,
        path: &str,
        path_item: &'a Value,
        method: &str,
        op: &'a Value,
        inherited: &Value,
        loc: &str,
    ) -> Result<Value> {
        let name = op["summary"]
            .as_str()
            .or_else(|| op["operationId"].as_str())
            .map(str::to_owned)
            .unwrap_or_else(|| format!("{} {path}", method.to_uppercase()));
        let auth = self.auth(&op["security"], loc);
        let effective = if auth["type"] == "inherit" {
            inherited
        } else {
            &auth
        };
        let custom = if effective["type"] == "apiKey" {
            string(effective, "name")
        } else {
            ""
        };
        let mut url = format!("{{{{baseUrl}}}}{path}");
        let mut path_vars = json!({});
        let mut params = vec![];
        let mut headers = vec![];
        let mut form = vec![];
        let mut body = json!({"type":"none"});
        let mut parameter_map = Vec::<(&str, &str, &Value)>::new();
        for p in rows(&path_item["parameters"]).chain(rows(&op["parameters"])) {
            let p = self.resolve(p, loc);
            let (name, place) = (string(p, "name"), string(p, "in"));
            parameter_map.retain(|(k, i, _)| name != *k || place != *i);
            parameter_map.push((name, place, p));
        }
        let consumes = op.get("consumes").unwrap_or(&self.root["consumes"]);
        for (name, place, p) in parameter_map {
            let s = self.resolve(&p["schema"], loc);
            let v = p
                .get("example")
                .or_else(|| p.get("x-example"))
                .or_else(|| p.get("default"))
                .or_else(|| s.get("example"))
                .or_else(|| s.get("default"))
                .or_else(|| rows(&s["enum"]).next())
                .unwrap_or(&Value::Null);
            let content = public::field(
                name,
                &value_text(v),
                name.eq_ignore_ascii_case(custom),
                self.report,
                loc,
            );
            let row = json!({"name":name,"value":content,"enabled":p["required"]==true || !content.is_empty(),"description":description(&p["description"])});
            match place {
                "query" => params.push(row),
                "path" => {
                    if url.contains(&format!("{{{name}}}")) {
                        url = url.replace(&format!("{{{name}}}"), &format!(":{name}"));
                    }
                    path_vars[name] = content.into();
                }
                "header" => headers.push(row),
                "formData" => {
                    form.push(row);
                }
                "body" => {
                    let mime = rows(consumes)
                        .find_map(Value::as_str)
                        .unwrap_or("application/json");
                    body = self.make_body(mime, &p["schema"], None, loc)?;
                    headers.push(json!({"name":"Content-Type","value":mime}));
                }
                _ => self.report.warn("parameter", loc),
            }
        }
        if !form.is_empty() {
            body = json!({"type":if rows(consumes).any(|v|v=="multipart/form-data") {"multipart"}else{"form"},"rows":form});
        }
        if let Some(raw) = op.get("requestBody") {
            let rb = self.resolve(raw, loc);
            if let Some((mime, media)) = preferred(&rb["content"]) {
                body = self.make_body(mime, &media["schema"], example(media), loc)?;
                if headers
                    .iter()
                    .all(|r| !string(r, "name").eq_ignore_ascii_case("content-type"))
                    && !matches!(string(&body, "type"), "multipart" | "form")
                {
                    headers.push(json!({"name":"Content-Type","value":mime}));
                }
                if pairs(&rb["content"]).count() > 1 {
                    self.report.warn("body", loc);
                }
            }
        }
        let mut examples = vec![];
        let produces =
            rows(op.get("produces").unwrap_or(&self.root["produces"])).find_map(Value::as_str);
        let mut schemas = json!({});
        for (code, response) in pairs(&op["responses"]) {
            let response = self.resolve(response, loc);
            let media = preferred(&response["content"]);
            let raw = media
                .and_then(|(_, m)| m.get("schema"))
                .or_else(|| response.get("schema"));
            let schema = raw
                .map(|raw| self.schema(raw, loc, &mut vec![], 0))
                .transpose()?;
            if let Ok(status) = code.parse::<u16>()
                && (200..=599).contains(&status)
            {
                let start = examples.len();
                for (mime, data) in pairs(&response["content"]) {
                    if let Some(v) = data.get("example") {
                        examples.push(self.response(status, mime, mime, Some(v), loc));
                    }
                    for (name, ex) in pairs(&data["examples"]) {
                        if let Some(v) = self.resolve(ex, loc).get("value") {
                            examples.push(self.response(status, name, mime, Some(v), loc));
                        }
                    }
                }
                for (mime, v) in pairs(&response["examples"]) {
                    examples.push(self.response(status, mime, mime, Some(v), loc));
                }
                if examples.len() == start {
                    let mime = media.map(|(m, _)| m.as_str()).or(produces).unwrap_or(
                        if schema.is_some() {
                            "application/json"
                        } else {
                            ""
                        },
                    );
                    let sample = schema.as_ref().map(schema::sample);
                    examples.push(self.response(status, code, mime, sample.as_ref(), loc));
                }
            }
            if let Some(schema) = schema {
                schemas[code] = schema;
            }
        }
        let mut vars = vec![];
        if let Some(server) = rows(op.get("servers").unwrap_or(&path_item["servers"])).next() {
            vars.push(json!({"name":"baseUrl","value":self.base_url(server,loc)}));
        }
        let spec_path = url.clone();
        let spec_headers = headers
            .iter()
            .map(|h| h["name"].clone())
            .collect::<Vec<_>>();
        let url = public::address(&url, Some(&params), custom, self.report, loc);
        Ok(
            json!({"name":name,"method":method.to_uppercase(),"url":url,"auth":auth,"description":description(&op["description"]),
            "body":body,"params":params,"headers":headers,"pathParams":path_vars,"examples":examples,"responseSchemas":schemas,"operationId":op["operationId"],"specKind":"openapi","specPath":spec_path,"specHeaders":spec_headers,"variables":vars}),
        )
    }

    fn make_body(
        &mut self,
        mime: &str,
        s: &'a Value,
        example: Option<&Value>,
        loc: &str,
    ) -> Result<Value> {
        let schema = self.schema(s, loc, &mut vec![], 0)?;
        let mut sample = example.cloned().unwrap_or_else(|| schema::sample(&schema));
        public::json(&mut sample, self.report, loc);
        if matches!(
            mime,
            "application/x-www-form-urlencoded" | "multipart/form-data"
        ) {
            let fields = pairs(&sample)
                .map(|(k, v)| json!({"name":k,"value":value_text(v)}))
                .collect::<Vec<_>>();
            return Ok(
                json!({"type":if mime=="multipart/form-data"{"multipart"}else{"form"},"rows":fields, "schema":schema}),
            );
        }
        let kind = if mime.contains("json") {
            "json"
        } else if mime.contains("xml") {
            "xml"
        } else {
            "text"
        };
        let text = if kind == "json" {
            serde_json::to_string_pretty(&sample).map_err(|_| INVALID)?
        } else {
            public::raw_body(&value_text(&sample), self.report, loc)
        };
        Ok(json!({"type":kind,"text":text,"schema":schema}))
    }

    fn response(
        &mut self,
        status: u16,
        name: &str,
        mime: &str,
        body: Option<&Value>,
        loc: &str,
    ) -> Value {
        let text = body
            .map(|v| {
                if mime.contains("json") {
                    v.to_string()
                } else {
                    value_text(v)
                }
            })
            .unwrap_or_default();
        json!({"status":status,"name":name,"contentType":mime,"body":public::raw_body(&text,self.report,loc)})
    }
}

fn preferred(v: &Value) -> Option<(&String, &Value)> {
    pairs(v)
        .find(|(k, _)| k.contains("json"))
        .or_else(|| pairs(v).next())
}
fn example(v: &Value) -> Option<&Value> {
    v.get("example")
        .or_else(|| pairs(&v["examples"]).find_map(|(_, e)| e.get("value")))
}

pub(super) fn convert(doc: &Value, source: Option<&str>, report: &mut Report) -> Result<Plan> {
    let version = string(doc, "openapi");
    if !(version.starts_with("3.0.") || version.starts_with("3.1.") || doc["swagger"] == "2.0") {
        return Err(INVALID.into());
    }
    if !doc["paths"].is_object() {
        return Err(INVALID.into());
    }
    let mut spec = Spec {
        root: doc,
        source: source.and_then(|s| url::Url::parse(s).ok()),
        report,
        budget: MAX_BYTES * 2,
    };
    let auth = spec.auth(&doc["security"], "security");
    let mut servers = rows(&doc["servers"]).cloned().collect::<Vec<_>>();
    if doc["swagger"] == "2.0" {
        let host = doc["host"].as_str().map(str::to_owned).or_else(|| {
            spec.source
                .as_ref()
                .and_then(|u| u.host_str())
                .map(str::to_owned)
        });
        if let Some(host) = host {
            let schemes: Vec<_> = rows(&doc["schemes"]).filter_map(Value::as_str).collect();
            let fallback = spec.source.as_ref().map_or("https", |u| u.scheme());
            for scheme in if schemes.is_empty() {
                vec![fallback]
            } else {
                schemes
            } {
                servers.push(json!(format!(
                    "{scheme}://{host}{}",
                    string(doc, "basePath")
                )));
            }
        } else {
            servers.push(doc.get("basePath").cloned().unwrap_or(json!("/")));
        }
    }
    if servers.is_empty() {
        servers.push(json!("/"));
    }
    if servers.len() > 256 {
        return Err(LIMIT.into());
    }
    let mut envs = vec![];
    for (i, server) in servers.iter().enumerate() {
        let name = server["description"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format!("server-{}", i + 1));
        let loc = format!("servers/{i}");
        let base = spec.base_url(server, &loc);
        let mut vars = vec![json!({"name":"baseUrl","value":base})];
        let schemes = doc["components"]
            .get("securitySchemes")
            .unwrap_or(&doc["securityDefinitions"]);
        for (key, scheme) in pairs(schemes) {
            let s = spec.resolve(scheme, &loc);
            vars.push(json!({"name":key,"secret":true}));
            if s["type"] == "oauth2"
                && let Some((grant, raw)) = auth::flow(s)
            {
                vars.extend(auth::variables(key, grant, raw, &base, spec.report, &loc));
            }
            if matches!(
                string(s, "scheme").to_ascii_lowercase().as_str(),
                "basic" | "digest"
            ) || s["type"] == "basic"
            {
                vars.push(json!({"name":format!("{key}_user"),"value":""}));
            }
        }
        envs.push(json!({"name":name,"production":false,"variables":vars}));
    }
    let mut tags: BTreeMap<String, Vec<Node>> = BTreeMap::new();
    let mut items = vec![];
    let mut operations = 0;
    for (path, path_item) in pairs(&doc["paths"]) {
        if !path.starts_with('/') {
            continue;
        }
        let path_item = spec.resolve(path_item, path);
        for (method, op) in pairs(path_item).filter(|(m, _)| {
            matches!(
                m.as_str(),
                "get" | "put" | "post" | "delete" | "options" | "head" | "patch" | "trace"
            )
        }) {
            operations += 1;
            if operations > collection::MAX_ENTRIES {
                return Err(LIMIT.into());
            }
            let loc = format!("paths/{path}/{method}");
            let meta = spec.request(path, path_item, method, op, &auth, &loc)?;
            let size = serde_json::to_vec(&meta).map_err(|_| INVALID)?.len();
            spec.budget = spec.budget.checked_sub(size).ok_or(LIMIT)?;
            let node = Node {
                meta,
                children: None,
            };
            if let Some(tag) = op["tags"].get(0).and_then(Value::as_str) {
                tags.entry(tag.into()).or_default().push(node);
                if rows(&op["tags"]).count() > 1 {
                    spec.report.warn("tag", &loc);
                }
            } else {
                items.push(node);
            }
        }
    }
    items.extend(tags.into_iter().map(|(name, children)| Node {
        meta: json!({"name":name}),
        children: Some(children),
    }));
    Ok(Plan {
        meta: json!({"name":doc["info"]["title"].as_str().ok_or(INVALID)?,"description":description(&doc["info"]["description"]),"auth":auth}),
        items,
        environments: envs,
    })
}
