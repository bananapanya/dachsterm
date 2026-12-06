//! Bruno collection directories. Treat blocks as data, including script and test bodies.
use super::*;
use std::collections::BTreeMap;
use std::io::Read;

type Blocks = BTreeMap<String, String>;
fn block<'a>(doc: &'a Blocks, name: &str) -> &'a str {
    doc.get(name).map_or("", String::as_str)
}

fn parse_blocks(text: &str) -> Result<Blocks> {
    let mut blocks = Blocks::new();
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    while let Some(line) = lines.next() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') || l.starts_with("//") {
            continue;
        }
        let Some((name, rest)) = l.split_once(['{', '[']) else {
            return Err(INVALID.into());
        };
        let name = name.trim();
        let open = l[name.len()..].trim_start().as_bytes().first().copied();
        let end = if open == Some(b'{') { "}" } else { "]" };
        if name.is_empty() || name.chars().any(char::is_whitespace) {
            return Err(INVALID.into());
        }
        let contents = if let Some(s) = rest.trim_end().strip_suffix(end) {
            s.trim().into()
        } else {
            if !rest.trim().is_empty() {
                return Err(INVALID.into());
            }
            let indent = line.len() - line.trim_start().len();
            let mut body = vec![];
            let mut closed = false;
            for v in lines.by_ref() {
                if v.trim() == end && v.len() - v.trim_start().len() <= indent {
                    closed = true;
                    break;
                }
                body.push(v);
            }
            if !closed {
                return Err(INVALID.into());
            }
            let cut = body
                .iter()
                .filter(|v| !v.trim().is_empty())
                .map(|v| v.len() - v.trim_start_matches([' ', '\t']).len())
                .min()
                .unwrap_or(0);
            body.iter()
                .map(|v| v.get(cut..).unwrap_or(""))
                .collect::<Vec<_>>()
                .join("\n")
        };
        if blocks.insert(name.into(), contents).is_some() {
            return Err(INVALID.into());
        }
    }
    Ok(blocks)
}

fn entries(text: &str) -> Vec<Value> {
    let mut result = vec![];
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        let line = line.trim();
        let (enabled, line) = line.strip_prefix('~').map_or((true, line), |s| (false, s));
        let (key, raw) = if line.starts_with('"') {
            let mut decoder = serde_json::Deserializer::from_str(line).into_iter::<String>();
            let Some(Ok(key)) = decoder.next() else {
                continue;
            };
            let Some(val) = line[decoder.byte_offset()..].trim_start().strip_prefix(':') else {
                continue;
            };
            (key, val)
        } else {
            let Some((key, val)) = line.split_once(':') else {
                continue;
            };
            (key.trim().to_owned(), val)
        };
        if key.is_empty() {
            continue;
        }
        let raw = raw.trim();
        let value = if raw == "'''" {
            let v: Vec<_> = lines.by_ref().take_while(|l| l.trim() != "'''").collect();
            v.join("\n")
        } else {
            raw.into()
        };
        result.push(json!({"name":key,"value":value,"enabled":enabled}));
    }
    result
}

fn property<'a>(rows: &'a [Value], name: &str) -> &'a str {
    rows.iter()
        .find(|r| r["name"] == name && r["enabled"] != false)
        .map_or("", |r| string(r, "value"))
}

fn auth(doc: &Blocks, kind: &str, report: &mut Report, loc: &str) -> Value {
    let rows = entries(block(doc, &format!("auth:{kind}")));
    let get = |name: &str| property(&rows, name);
    match kind {
        "" | "inherit" => json!({"type":"inherit"}),
        "none" => json!({"type":"none"}),
        "basic" => {
            json!({"type":"basic","username":get("username"),"password":public::field("password",get("password"),true,report,loc)})
        }
        "bearer" => {
            json!({"type":"bearer","token":public::field("token",get("token"),true,report,loc)})
        }
        "apikey" => {
            json!({"type":"apiKey","name":get("key"),"location":if get("placement").eq_ignore_ascii_case("query"){"query"}else{"header"},"value":public::field("value",get("value"),true,report,loc)})
        }
        _ => {
            report.warn("auth", loc);
            json!({"type":"none"})
        }
    }
}

fn variables(
    doc: &Blocks,
    section: &str,
    environment: bool,
    report: &mut Report,
    loc: &str,
) -> Vec<Value> {
    let names = block(doc, "vars:secret")
        .lines()
        .map(|s| s.trim().trim_end_matches(','))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>();
    let mut out = vec![];
    for row in entries(block(doc, section)) {
        let name = string(&row, "name");
        if super::super::env::valid_key(name).is_err() {
            report.warn("variable", loc);
            continue;
        }
        let secret = names.contains(&name) || public::private(name);
        let v = public::field(name, string(&row, "value"), secret, report, loc);
        let val = if secret && environment {
            json!({"name":name,"secret":true})
        } else {
            json!({"name":name,"value":v,"enabled":row["enabled"]})
        };
        out.push(val);
    }
    if environment {
        for name in names {
            if super::super::env::valid_key(name).is_ok() && !out.iter().any(|r| r["name"] == name)
            {
                out.push(json!({"name":name,"secret":true}));
            }
        }
    }
    out
}

fn description_text(doc: &Blocks, report: &mut Report, loc: &str) -> String {
    let mut text = block(doc, "docs").to_string();
    for (name, script) in doc {
        if name.starts_with("script:")
            || name == "tests"
            || name == "assert"
            || name == "vars:post-response"
        {
            report.warn("script", loc);
            text.push_str(&public::script(script, report, loc));
        }
    }
    text
}
fn common(doc: &Blocks, fallback: &str, report: &mut Report, loc: &str) -> Value {
    let meta = entries(block(doc, "meta"));
    let named = property(&meta, "name");
    let kind = doc
        .keys()
        .find_map(|k| k.strip_prefix("auth:"))
        .unwrap_or("inherit");
    let auth = auth(doc, kind, report, loc);
    let headers = entries(block(doc, "headers"))
        .into_iter()
        .map(|mut h| {
            let k = string(&h, "name");
            h["value"] = public::field(
                k,
                string(&h, "value"),
                auth["type"] == "apiKey" && string(&auth, "name").eq_ignore_ascii_case(k),
                report,
                loc,
            )
            .into();
            h
        })
        .collect::<Vec<_>>();
    json!({"name":if named.is_empty(){fallback}else{named}, "seq":property(&meta,"seq").parse::<i64>().unwrap_or(i64::MAX),
        "description":description_text(doc,report,loc),"auth":auth, "headers":headers, "variables":variables(doc,"vars:pre-request",false,report,loc)})
}

fn request_doc(doc: &Blocks, name: &str, report: &mut Report, loc: &str) -> Result<Option<Node>> {
    let meta = entries(block(doc, "meta"));
    if !matches!(property(&meta, "type"), "http" | "") {
        report.warn("item", loc);
        return Ok(None);
    }
    let Some((method, op)) = doc.iter().find(|(name, _)| {
        matches!(
            name.as_str(),
            "get" | "head" | "post" | "put" | "delete" | "patch" | "options" | "trace" | "connect"
        )
    }) else {
        report.warn("item", loc);
        return Ok(None);
    };
    let op = entries(op);
    let a = auth(doc, property(&op, "auth"), report, loc);
    let kind = property(&op, "body");
    let value = block(doc, &format!("body:{kind}"));
    let b = match kind {
        "" | "none" => json!({"type":"none"}),
        "xml" | "text" | "json" => json!({"type":kind,"text":value}),
        "form-urlencoded" | "multipart-form" => {
            let mut fields = entries(value);
            for f in &mut fields {
                if string(f, "value").starts_with("@file(") {
                    f["enabled"] = false.into();
                    f["file"] = "".into();
                    f["value"] = "".into();
                    report.warn("body", loc);
                }
            }
            json!({"type":if kind=="form-urlencoded"{"form"}else{"multipart"},"rows":fields})
        }
        _ => {
            report.warn("body", loc);
            json!({"type":"none"})
        }
    };
    let params = entries(block(doc, "params:query"));
    let headers = entries(block(doc, "headers"));
    let mut node = curl::sanitized_request(
        &json!({"url":property(&op,"url"),"method":method.to_ascii_uppercase(),
        "auth":a,"body":b,"params":params,"headers":headers}),
        name,
        report,
        loc,
    )?;
    if !params.is_empty() {
        let url = public::address(
            property(&op, "url"),
            node.meta["params"].as_array().map(Vec::as_slice),
            string(&a, "name"),
            report,
            loc,
        );
        node.meta["url"] = url.into();
    }
    let mut paths = json!({});
    for r in entries(block(doc, "params:path")) {
        let key = string(&r, "name");
        paths[key] = public::field(key, string(&r, "value"), false, report, loc).into();
    }
    let title = property(&meta, "name");
    if !title.is_empty() {
        node.meta["name"] = title.into();
    }
    node.meta["pathParams"] = paths;
    node.meta["seq"] = property(&meta, "seq")
        .parse::<i64>()
        .unwrap_or(i64::MAX)
        .into();
    node.meta["variables"] = json!(variables(doc, "vars:pre-request", false, report, loc));
    node.meta["description"] = description_text(doc, report, loc).into();
    Ok(Some(node))
}

struct Collection<'a> {
    root: &'a Path,
    bytes: usize,
    count: usize,
    envs: Vec<Value>,
    report: &'a mut Report,
}
impl Collection<'_> {
    fn text(&mut self, path: &Path) -> Result<String> {
        let meta = fs::symlink_metadata(path).map_err(disk)?;
        if files::is_link(&meta) || !meta.is_file() || meta.len() > self.bytes as u64 {
            return Err(LIMIT.into());
        }
        let mut s = String::new();
        fs::File::open(path)
            .map_err(disk)?
            .take(self.bytes as u64 + 1)
            .read_to_string(&mut s)
            .map_err(|_| INVALID)?;
        self.bytes = self.bytes.checked_sub(s.len()).ok_or(LIMIT)?;
        Ok(s)
    }
    fn listing(&mut self, dir: &Path) -> Result<Vec<PathBuf>> {
        let mut out = vec![];
        for e in fs::read_dir(dir).map_err(disk)? {
            self.count = self.count.checked_sub(1).ok_or(LIMIT)?;
            let path = e.map_err(disk)?.path();
            let name = path.file_name().and_then(|n| n.to_str()).ok_or(INVALID)?;
            if name.starts_with('.') || name == "node_modules" {
                continue;
            }
            let m = fs::symlink_metadata(&path).map_err(disk)?;
            if files::is_link(&m) {
                self.report.warn("item", name);
            } else if m.is_dir() || m.is_file() && path.extension().is_some_and(|e| e == "bru") {
                out.push(path);
            }
        }
        out.sort();
        Ok(out)
    }
    fn folder(&mut self, dir: &Path, name: &str, depth: usize) -> Result<Node> {
        if depth > collection::MAX_DEPTH {
            return Err(LIMIT.into());
        }
        let mut meta = json!({"name":name,"seq":i64::MAX});
        let mut items = vec![];
        for path in self.listing(dir)? {
            let loc = path
                .strip_prefix(self.root)
                .map_err(|_| INVALID)?
                .to_string_lossy()
                .replace('\\', "/");
            let stem = path.file_stem().and_then(|v| v.to_str()).ok_or(INVALID)?;
            let filename = path.file_name().and_then(|v| v.to_str()).ok_or(INVALID)?;
            if path.is_dir() {
                if depth == 0 && filename == "environments" {
                    for envpath in self.listing(&path)? {
                        if !envpath.is_file() {
                            continue;
                        }
                        if self.envs.len() >= 256 {
                            return Err(LIMIT.into());
                        }
                        let envname = envpath
                            .file_stem()
                            .and_then(|n| n.to_str())
                            .ok_or(INVALID)?;
                        let doc = parse_blocks(&self.text(&envpath)?)?;
                        self.envs.push(json!({"name":envname,"variables":variables(&doc,"vars",true,self.report,envname)}));
                    }
                } else {
                    items.push(self.folder(&path, filename, depth + 1)?);
                }
            } else {
                let doc = parse_blocks(&self.text(&path)?)?;
                if filename
                    == if depth == 0 {
                        "collection.bru"
                    } else {
                        "folder.bru"
                    }
                {
                    meta = common(&doc, name, self.report, &loc);
                } else if let Some(node) = request_doc(&doc, stem, self.report, &loc)? {
                    items.push(node);
                }
            }
        }
        items.sort_by_key(|n| n.meta["seq"].as_i64().unwrap_or(i64::MAX));
        Ok(Node {
            meta,
            children: Some(items),
        })
    }
}

pub(super) fn read(dir: &Path, report: &mut Report) -> Result<Plan> {
    let root = files::canonical_root(dir)?;
    let mut c = Collection {
        root: &root,
        bytes: MAX_BYTES,
        count: collection::MAX_ENTRIES,
        envs: vec![],
        report,
    };
    let config: Value = serde_json::from_str(
        c.text(&root.join("bruno.json"))?
            .trim_start_matches('\u{feff}'),
    )
    .map_err(|_| INVALID)?;
    let name = config["name"]
        .as_str()
        .or_else(|| root.file_name()?.to_str())
        .ok_or(INVALID)?;
    let node = c.folder(&root, name, 0)?;
    Ok(Plan {
        meta: node.meta,
        items: node.children.unwrap_or_default(),
        environments: c.envs,
    })
}
