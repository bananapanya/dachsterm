use super::*;

fn fields(input: &Value, custom: &str, report: &mut Report, loc: &str) -> Vec<Value> {
    rows(input).map(|r|{
        let k=string(r,"name");
        let mut v=json!({"name":k,"value":public::field(k,string(r,"value"),k.eq_ignore_ascii_case(custom),report,loc),"enabled":r["enabled"]!=false});
        if let Some(f)=r["file"].as_str(){
            v["file"]=public::attachment(f).unwrap_or("").into();
            if v["file"]=="" {v["enabled"]=false.into();report.warn("body",loc);}
        }
        v
    }).collect()
}

pub(super) fn request(input: &Value, report: &mut Report) -> Result<Node> {
    let mut node = sanitized_request(input, "curl", report, "curl")?;
    if node.meta["auth"]["type"] == "inherit" {
        node.meta["auth"] = json!({"type":"none"});
    }
    Ok(node)
}

pub(super) fn sanitized_request(
    input: &Value,
    name: &str,
    report: &mut Report,
    loc: &str,
) -> Result<Node> {
    if serde_json::to_vec(input).map_err(|_| INVALID)?.len() > MAX_BYTES {
        return Err(LIMIT.into());
    }
    let method = string(input, "method");
    if method.is_empty() || method.len() > 64 || !method.bytes().all(|c| c.is_ascii_graphic()) {
        return Err(INVALID.into());
    }
    let a = &input["auth"];
    let secret = |k: &str| a["secret"].as_str().or_else(|| a[k].as_str()).unwrap_or("");
    let auth = match string(a, "type") {
        kind @ ("basic" | "digest") => {
            json!({"type":kind,"username":string(a,"username"),"password":public::field("password",secret("password"),true,report,loc)})
        }
        "bearer" => {
            json!({"type":"bearer","token":public::field("token",secret("token"),true,report,loc)})
        }
        "apiKey" => {
            json!({"type":"apiKey","name":string(a,"name"),"location":if a["location"]=="query"{"query"}else{"header"},"value":public::field("value",secret("value"),true,report,loc)})
        }
        "inherit" => json!({"type":"inherit"}),
        "none" | "" => json!({"type":"none"}),
        _ => return Err(INVALID.into()),
    };
    let custom = string(&auth, "name");
    let b = &input["body"];
    let mode = string(b, "type");
    let body = match mode {
        "" | "none" => json!({"type":"none"}),
        "json" | "xml" | "text" => {
            json!({"type":mode,"text":public::raw_body(string(b,"text"),report,loc)})
        }
        "form" | "multipart" => json!({"type":mode,"rows":fields(&b["rows"],custom,report,loc)}),
        "binary" => {
            let source = public::attachment(string(b, "source")).unwrap_or("");
            if source.is_empty() {
                report.warn("body", loc);
            }
            json!({"type":mode,"source":source})
        }
        _ => return Err(INVALID.into()),
    };
    let mut settings = json!({});
    for k in ["verifyTls", "followRedirects"] {
        if let Some(v) = input["settings"][k].as_bool() {
            settings[k] = v.into();
        }
    }
    let raw = input["url"].as_str().ok_or(INVALID)?;
    if raw.is_empty() {
        return Err(INVALID.into());
    }
    Ok(Node {
        meta: json!({"name":name,"method":method,"url":public::address(raw,None,custom,report,loc),"auth":auth,
        "headers":fields(&input["headers"],custom,report,loc),"params":fields(&input["params"],custom,report,loc),"body":body,"settings":settings}),
        children: None,
    })
}
