use super::*;

// OpenAPI 3 may offer several OAuth flows. Prefer the non-interactive client grant.
pub(super) fn flow(scheme: &Value) -> Option<(&'static str, &str)> {
    for (grant, swagger) in [
        ("clientCredentials", "application"),
        ("password", "password"),
    ] {
        let flow = if scheme["flow"] == swagger {
            scheme
        } else {
            &scheme["flows"][grant]
        };
        if let Some(url) = flow["tokenUrl"].as_str().filter(|s| !s.trim().is_empty()) {
            return Some((grant, url));
        }
    }
    None
}

pub(super) fn oauth(name: &str, grant: &str, scopes: &Value) -> Value {
    let reference = |suffix: &str| format!("{{{{{name}{suffix}}}}}");
    let mut auth = json!({
        "type":"oauth2", "grant":grant, "tokenUrl":reference("_tokenUrl"),
        "clientId":reference("_clientId"), "secret":reference(""),
        "scope":rows(scopes).filter_map(Value::as_str).collect::<Vec<_>>().join(" ")
    });
    if grant == "password" {
        auth["username"] = reference("_user").into();
        auth["resourcePassword"] = reference("_password").into();
    }
    auth
}

pub(super) fn variables(
    name: &str,
    grant: &str,
    raw: &str,
    base: &str,
    report: &mut Report,
    loc: &str,
) -> Vec<Value> {
    let absolute = url::Url::parse(raw).ok().or_else(|| {
        url::Url::parse(&format!("{}/", base.trim_end_matches('/')))
            .ok()?
            .join(raw)
            .ok()
    });
    let token_url = absolute.map_or_else(|| raw.into(), |url| url.to_string());
    let mut vars = vec![
        json!({"name":format!("{name}_tokenUrl"),"value":public::address(&token_url,None,"",report,loc)}),
        json!({"name":format!("{name}_clientId"),"value":""}),
    ];
    if grant == "password" {
        vars.push(json!({"name":format!("{name}_user"),"value":""}));
        vars.push(json!({"name":format!("{name}_password"),"secret":true}));
    }
    vars
}
