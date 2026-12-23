use super::super::{
    extraction::{json, xml},
    files, request,
};
use crate::storage::Result;
use hyper::HeaderMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, net::IpAddr};

pub(super) type Fields = BTreeMap<String, String>;
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct Spec {
    pub format: u8,
    pub protocol: String,
    pub bind: IpAddr,
    pub port: u16,
    pub certificate: String,
    pub private_key: String,
    pub upstream: String,
    pub routes: Vec<Route>,
}
impl Default for Spec {
    fn default() -> Self {
        Self {
            format: 1,
            protocol: "http".into(),
            bind: std::net::Ipv4Addr::LOCALHOST.into(),
            port: 0,
            certificate: String::new(),
            private_key: String::new(),
            upstream: String::new(),
            routes: vec![],
        }
    }
}
#[derive(Deserialize, Serialize)]
pub(super) struct Route {
    #[serde(
        default,
        rename = "soapOperation",
        skip_serializing_if = "String::is_empty"
    )]
    pub soap_operation: String,
    #[serde(
        default,
        rename = "soapAction",
        skip_serializing_if = "String::is_empty"
    )]
    soap_action: String,
    #[serde(default, rename = "soapBody", skip_serializing_if = "String::is_empty")]
    soap_body: String,
    #[serde(
        default,
        rename = "soapVersion",
        skip_serializing_if = "String::is_empty"
    )]
    soap_version: String,
    #[serde(
        default,
        rename = "soapNamespace",
        skip_serializing_if = "Option::is_none"
    )]
    soap_namespace: Option<String>,
    #[serde(default, rename = "soapActionRequired")]
    soap_action_required: bool,
    pub method: String,
    pub path: String,
    pub rules: Vec<Rule>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Rule {
    pub conditions: Vec<Condition>,
    pub any: bool,
    pub responses: Vec<Reply>,
    pub repeat_last: bool,
    pub store: Fields,
    pub remove: Vec<String>,
}
#[derive(Deserialize, Serialize)]
pub(super) struct Condition {
    pub field: String,
    pub op: String,
    #[serde(default)]
    pub value: String,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Reply {
    pub status: u16,
    pub headers: Fields,
    pub body: String,
    pub file: String,
    pub delay_ms: u64,
    pub max_delay_ms: u64,
    pub error_percent: u8,
    pub error_mode: String,
}
impl Default for Reply {
    fn default() -> Self {
        Self {
            status: 200,
            headers: Fields::new(),
            body: String::new(),
            file: String::new(),
            delay_ms: 0,
            max_delay_ms: 0,
            error_percent: 0,
            error_mode: "status".into(),
        }
    }
}

pub(super) fn validate(spec: &Spec) -> Result<()> {
    let valid_url = |s: &str| {
        url::Url::parse(s).is_ok_and(|u| {
            matches!(u.scheme(), "http" | "https")
                && u.has_host()
                && u.username().is_empty()
                && u.password().is_none()
                && u.query().is_none()
                && u.fragment().is_none()
        })
    };
    if spec.format != 1
        || !matches!(spec.protocol.as_str(), "http" | "https")
        || (!spec.upstream.is_empty() && !valid_url(&spec.upstream))
        || spec.routes.len() > 512
    {
        return Err(files::INVALID_METADATA.into());
    }
    for route in &spec.routes {
        if !route.path.starts_with('/')
            || [&route.soap_operation, &route.soap_action, &route.soap_body]
                .iter()
                .any(|s| s.len() > 2048)
            || !matches!(route.soap_version.as_str(), "" | "1.1" | "1.2")
            || route
                .soap_namespace
                .as_ref()
                .is_some_and(|ns| ns.len() > 2048)
            || route.path.len() > 2048
            || route.rules.len() > 128
            || route.method != "*" && hyper::Method::from_bytes(route.method.as_bytes()).is_err()
        {
            return Err(files::INVALID_METADATA.into());
        }
        for rule in &route.rules {
            if rule.responses.is_empty() || rule.responses.len() > 128 || rule.conditions.len() > 32
            {
                return Err(files::INVALID_METADATA.into());
            }
            for condition in &rule.conditions {
                if !matches!(
                    condition.op.as_str(),
                    "eq" | "ne"
                        | "contains"
                        | "starts"
                        | "regex"
                        | "exists"
                        | "missing"
                        | "gt"
                        | "lt"
                        | "range"
                        | "oneOf"
                ) || condition.value.len() > 4096
                    || condition.op == "regex"
                        && regex::RegexBuilder::new(&condition.value)
                            .size_limit(256 * 1024)
                            .build()
                            .is_err()
                {
                    return Err(files::INVALID_METADATA.into());
                }
            }
            for reply in &rule.responses {
                if !(200..=599).contains(&reply.status)
                    || reply.delay_ms > 60000
                    || reply.max_delay_ms > 60000
                    || reply.error_percent > 100
                    || !matches!(
                        reply.error_mode.as_str(),
                        "status" | "disconnect" | "timeout"
                    )
                    || (!reply.file.is_empty() && !reply.file.starts_with("data/"))
                    || reply.headers.iter().any(|(k, v)| {
                        hyper::header::HeaderName::try_from(k).is_err()
                            || hyper::header::HeaderValue::try_from(v).is_err()
                            || request::sensitive_name(k) && !super::super::vars::template_only(v)
                    })
                {
                    return Err(files::INVALID_METADATA.into());
                }
            }
        }
    }
    Ok(())
}

pub(super) struct Input<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub query: Fields,
    pub headers: &'a HeaderMap,
    pub body: &'a str,
    pub ip: IpAddr,
}

/// A client sends `/사용자` as percent-encoded bytes while the route is written as text.
fn decoded(segment: &str) -> std::borrow::Cow<'_, str> {
    percent_encoding::percent_decode_str(segment).decode_utf8_lossy()
}

fn capture(pattern: &str, path: &str) -> Option<(Vec<u8>, Fields)> {
    let mut score = Vec::new();
    let mut fields = Fields::new();
    let mut parts = path.trim_start_matches('/').split('/');
    for segment in pattern.trim_start_matches('/').split('/') {
        if segment == "*" {
            fields.insert("*".into(), parts.collect::<Vec<_>>().join("/"));
            score.push(0);
            return Some((score, fields));
        }
        let part = parts.next()?;
        if let Some(key) = segment.strip_prefix(':') {
            if part.is_empty() {
                return None;
            }
            fields.insert(key.into(), decoded(part).into_owned());
            score.push(1);
        } else if segment == part || decoded(segment) == decoded(part) {
            score.push(2);
        } else {
            return None;
        }
    }
    if parts.next().is_some() {
        return None;
    }
    score.push(3);
    Some((score, fields))
}

pub(super) fn route(routes: &[Route], req: &Input<'_>) -> Option<(usize, Fields)> {
    let header = |key| req.headers.get(key).and_then(|h| h.to_str().ok());
    let content_type = header("content-type").unwrap_or("");
    let mut params = content_type.split(';');
    let media = params.next().unwrap_or("").trim();
    let trim_action = |v: &str| v.trim().trim_matches('"').to_owned();
    let soap11 = header("soapaction").map(trim_action);
    let soap12 = params
        .filter_map(|p| p.split_once('='))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("action"))
        .map(|(_, v)| trim_action(v));
    let action = soap11.as_deref().or(soap12.as_deref());
    let body = std::cell::OnceCell::new();
    routes
        .iter()
        .enumerate()
        .filter(|(_, r)| r.method == "*" || r.method.eq_ignore_ascii_case(req.method))
        .filter_map(|(i, r)| {
            let (score, fields) = capture(&r.path, req.path)?;
            let desired = r.soap_operation.as_str();
            let soap = if !r.soap_version.is_empty() {
                let op = body
                    .get_or_init(|| super::super::soap::operation(req.body))
                    .as_ref()?;
                let (required_media, header_action) = if r.soap_version == "1.1" {
                    ("text/xml", soap11.as_deref())
                } else {
                    ("application/soap+xml", soap12.as_deref())
                };
                if op.version != r.soap_version
                    || !media.eq_ignore_ascii_case(required_media)
                    || (!r.soap_body.is_empty() && op.name != r.soap_body)
                    || r.soap_namespace
                        .as_ref()
                        .is_some_and(|ns| ns != &op.namespace)
                    || header_action.is_some_and(|a| a != r.soap_action)
                    || r.soap_action_required && header_action.is_none()
                {
                    return None;
                }
                if header_action.is_some() { 4 } else { 3 }
            } else if desired.is_empty() {
                0
            } else if action.is_some_and(|a| {
                !a.is_empty()
                    && (a == r.soap_action
                        || a == desired
                        || r.soap_action.is_empty()
                            && a.rsplit(['/', '#', ':']).next() == Some(desired))
            }) {
                2
            } else if body
                .get_or_init(|| super::super::soap::operation(req.body))
                .as_ref()
                .is_some_and(|b| b.name == r.soap_body || b.name == desired)
            {
                1
            } else {
                return None;
            };
            Some((
                (score, r.method != "*", soap, std::cmp::Reverse(i)),
                i,
                fields,
            ))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, i, fields)| (i, fields))
}

pub(super) struct Context<'a, 'b> {
    pub req: &'a Input<'b>,
    pub params: Fields,
    pub count: u64,
    pub sequences: &'a super::super::vars::Sequences,
    pub now: jiff::Zoned,
    pub dynamic: std::cell::RefCell<Fields>,
    pub variables: &'a Fields,
}
impl Context<'_, '_> {
    fn field(&self, key: &str, state: &Fields) -> Option<String> {
        let key = key.strip_prefix("request.").unwrap_or(key);
        if let Some(k) = key.strip_prefix("path.") {
            self.params.get(k).cloned()
        } else if let Some(k) = key.strip_prefix("query.") {
            self.req.query.get(k).cloned()
        } else if let Some(k) = key.strip_prefix("header.") {
            self.req.headers.get(k)?.to_str().ok().map(str::to_owned)
        } else if let Some(k) = key.strip_prefix("cookie.") {
            self.req
                .headers
                .get("cookie")?
                .to_str()
                .ok()?
                .split(';')
                .filter_map(|x| x.trim().split_once('='))
                .find(|(n, _)| *n == k)
                .map(|(_, v)| v.into())
        } else if let Some(expr) = key.strip_prefix("body ") {
            if expr.starts_with('$') {
                let v: Value = serde_json::from_str(self.req.body).ok()?;
                let found = json::first(&v, expr)?;
                Some(
                    found
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| found.to_string()),
                )
            } else {
                xml::Document::parse(self.req.body)?.first(expr)
            }
        } else if let Some(k) = key.strip_prefix("state.") {
            state.get(k).cloned()
        } else {
            match key {
                "body" => Some(self.req.body.into()),
                "method" => Some(self.req.method.into()),
                "remote" => Some(self.req.ip.to_string()),
                "count" => Some(self.count.to_string()),
                _ => self.variables.get(key).cloned(),
            }
        }
    }
    pub fn render(&self, text: &str, state: &Fields) -> Result<String> {
        let mut result = String::new();
        let mut start = 0;
        while let Some((a, b)) = super::super::vars::token(text, start)? {
            result.push_str(&text[start..a]);
            let key = text[a + 2..b - 2].trim();
            let value = match key {
                k if k.starts_with('$') => {
                    let cached = self.dynamic.borrow().get(k).cloned();
                    if let Some(prev) = cached {
                        prev
                    } else {
                        let words = super::super::vars::dynamic::words(k)?;
                        let (name, args) = words.split_first().ok_or(files::INVALID_METADATA)?;
                        let args = if args.last().is_some_and(|s| {
                            s.strip_prefix('#')
                                .is_some_and(|n| n.parse::<u32>().is_ok())
                        }) {
                            &args[..args.len() - 1]
                        } else {
                            args
                        };
                        let resolved = args
                            .iter()
                            .map(|s| self.render(s, state))
                            .collect::<Result<Vec<_>>>()?;
                        let values = resolved.iter().map(String::as_str).collect::<Vec<_>>();
                        let out =
                            super::super::vars::dynamic::value(name, &values, &self.now, |key| {
                                let mut seq = self.sequences.lock().unwrap();
                                if seq.len() >= 4096 && !seq.contains_key(key) {
                                    return Err(files::INVALID_METADATA.into());
                                }
                                let n = seq.entry(key.to_owned()).or_default();
                                *n = n.checked_add(1).ok_or(files::INVALID_METADATA)?;
                                Ok(*n)
                            })?;
                        self.dynamic.borrow_mut().insert(k.to_owned(), out.clone());
                        out
                    }
                }
                _ => self.field(key, state).unwrap_or_default(),
            };
            if result.len() + value.len() > 1024 * 1024 {
                return Err(files::INVALID_METADATA.into());
            }
            result.push_str(&value);
            start = b;
        }
        result.push_str(&text[start..]);
        Ok(result)
    }
    pub fn matches(&self, rule: &Rule, state: &Fields) -> bool {
        let check = |c: &Condition| {
            let value = self.field(&c.field, state);
            if c.op == "exists" {
                return value.is_some();
            }
            if c.op == "missing" {
                return value.is_none();
            }
            let Some(a) = value else { return false };
            let b = c.value.as_str();
            match c.op.as_str() {
                "eq" => a == b,
                "ne" => a != b,
                "contains" => a.contains(b),
                "starts" => a.starts_with(b),
                "regex" => regex::RegexBuilder::new(b)
                    .size_limit(256 * 1024)
                    .build()
                    .is_ok_and(|r| r.is_match(&a)),
                "oneOf" => b.split(',').any(|v| a == v.trim()),
                "gt" | "lt" => a
                    .parse::<f64>()
                    .ok()
                    .zip(b.parse::<f64>().ok())
                    .is_some_and(|(x, y)| if c.op == "gt" { x > y } else { x < y }),
                "range" => b
                    .split_once("..")
                    .and_then(|(lo, hi)| {
                        Some((
                            lo.parse::<f64>().ok()?,
                            a.parse::<f64>().ok()?,
                            hi.parse::<f64>().ok()?,
                        ))
                    })
                    .is_some_and(|(lo, x, hi)| lo <= x && x <= hi),
                _ => false,
            }
        };
        if rule.conditions.is_empty() {
            true
        } else if rule.any {
            rule.conditions.iter().any(check)
        } else {
            rule.conditions.iter().all(check)
        }
    }
}
#[cfg(test)]
mod soap_tests {
    use super::*;
    #[test]
    fn literal_route_segments_match_percent_encoded_requests() {
        let encoded = "/api/%EC%82%AC%EC%9A%A9%EC%9E%90/a%20b/7";
        let (_, fields) = capture("/api/사용자/a b/:id", encoded).unwrap();
        assert_eq!(fields["id"], "7");
        assert!(capture("/api/사용자/a b/:id", "/api/%EC%82%AC/a%20b/7").is_none());
        assert!(capture("/api/100%/:id", "/api/100%25/7").is_some());
    }
    #[test]
    fn versioned_soap_routes_match_media_envelope_body_qname_and_action() {
        let routes: Vec<Route> = serde_json::from_value(serde_json::json!([
            {"method":"POST","path":"/orders","soapVersion":"1.1","soapBody":"Lookup","soapNamespace":"urn:orders","soapAction":"urn:get","soapActionRequired":true,"rules":[]},
            {"method":"POST","path":"/orders","soapVersion":"1.2","soapBody":"Lookup","soapNamespace":"urn:orders","soapAction":"urn:get","rules":[]},
            {"method":"POST","path":"/orders","soapVersion":"1.2","soapBody":"Lookup","soapNamespace":"urn:stock","soapAction":"urn:get","rules":[]},
            {"method":"POST","path":"/orders","soapVersion":"1.2","soapBody":"Create","soapNamespace":"urn:orders","soapAction":"urn:create","rules":[]}
        ])).unwrap();
        let select = |version, mime: &str, action: Option<&str>, tag, ns| {
            let mut headers = HeaderMap::new();
            headers.insert("content-type", mime.parse().unwrap());
            if let Some(v) = action {
                headers.insert("soapaction", v.parse().unwrap());
            }
            let body = format!(
                r#"<s:Envelope xmlns:s="{version}"><s:Body><p:{tag} xmlns:p="{ns}"/></s:Body></s:Envelope>"#
            );
            route(
                &routes,
                &Input {
                    method: "POST",
                    path: "/orders",
                    headers: &headers,
                    body: &body,
                    query: Fields::new(),
                    ip: std::net::Ipv4Addr::LOCALHOST.into(),
                },
            )
            .map(|v| v.0)
        };
        use crate::api::soap::{SOAP11, SOAP12};
        let soap12 = "application/soap+xml; action=\"urn:get\"";
        assert_eq!(
            select(SOAP11, "text/xml", Some("urn:get"), "Lookup", "urn:orders"),
            Some(0)
        );
        assert_eq!(
            select(SOAP11, "text/xml", None, "Lookup", "urn:orders"),
            None
        );
        assert_eq!(
            select(SOAP12, soap12, None, "Lookup", "urn:orders"),
            Some(1)
        );
        assert_eq!(select(SOAP12, soap12, None, "Lookup", "urn:stock"), Some(2));
        assert_eq!(
            select(SOAP12, "application/soap+xml", None, "Create", "urn:orders"),
            Some(3)
        );
        assert_eq!(select(SOAP12, soap12, None, "Create", "urn:orders"), None);
        assert_eq!(select(SOAP12, soap12, None, "Lookup", "urn:other"), None);
        assert_eq!(select(SOAP11, soap12, None, "Lookup", "urn:orders"), None);
    }
    #[test]
    fn soap_mock_dispatches_by_action_or_first_body_element() {
        let routes: Vec<Route> = serde_json::from_value(serde_json::json!([
            {"method":"POST","path":"/","rules":[]},
            {"method":"POST","path":"/","soapOperation":"quote","rules":[]},
            {"method":"POST","path":"/","soapOperation":"makeOrder","soapAction":"urn:legacy:add","soapBody":"Create","rules":[]}
        ]))
        .unwrap();
        let mut h = HeaderMap::new();
        let body = r#"<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><quote/></s:Body></s:Envelope>"#;
        let select = |headers: &HeaderMap, body: &str| {
            route(
                &routes,
                &Input {
                    method: "POST",
                    path: "/",
                    query: Fields::new(),
                    headers,
                    body,
                    ip: std::net::Ipv4Addr::LOCALHOST.into(),
                },
            )
            .unwrap()
            .0
        };
        assert_eq!(select(&h, body), 1);
        assert_eq!(select(&h, "<quote/>"), 0);
        h.insert("soapaction", "\"urn:quote\"".parse().unwrap());
        assert_eq!(select(&h, ""), 1);
        h.clear();
        assert_eq!(select(&h, &body.replace("quote", "Create")), 2);
        h.insert("soapaction", "\"urn:legacy:add\"".parse().unwrap());
        assert_eq!(select(&h, body), 2);
        h.clear();
        h.insert(
            "content-type",
            "application/soap+xml; action=\"urn:quote\""
                .parse()
                .unwrap(),
        );
        assert_eq!(select(&h, ""), 1);
    }
}
