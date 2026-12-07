use super::*;
use roxmltree::{Document, Node as Xml, ParsingOptions};
use std::collections::BTreeMap;
mod schema;
#[cfg(test)]
mod tests;
const W: &str = "http://schemas.xmlsoap.org/wsdl/";
const X: &str = "http://www.w3.org/2001/XMLSchema";
const S11: &str = "http://schemas.xmlsoap.org/wsdl/soap/";
const S12: &str = "http://schemas.xmlsoap.org/wsdl/soap12/";

fn child<'a>(n: Xml<'a, 'a>, ns: &str, tag: &str) -> Option<Xml<'a, 'a>> {
    n.children().find(|c| c.has_tag_name((ns, tag)))
}
fn namespace<'a>(n: Xml<'a, 'a>) -> &'a str {
    n.ancestors()
        .find_map(|p| p.attribute("targetNamespace"))
        .unwrap_or("")
}
fn qualified<'a>(n: Xml<'a, 'a>, qname: &'a str) -> (&'a str, &'a str) {
    let (prefix, name) = qname
        .split_once(':')
        .map_or((None, qname), |(p, l)| (Some(p), l));
    (
        n.lookup_namespace_uri(prefix)
            .unwrap_or_else(|| namespace(n)),
        name,
    )
}
struct Index<'a> {
    values: BTreeMap<(&'a str, &'a str, &'a str), Xml<'a, 'a>>,
}
impl<'a> Index<'a> {
    fn find(&self, n: Xml<'a, 'a>, attribute: &str, tag: &str) -> Option<Xml<'a, 'a>> {
        let (ns, name) = qualified(n, n.attribute(attribute)?);
        self.values.get(&(ns, tag, name)).copied()
    }
}
pub(crate) fn parse_xml(raw: &str) -> Result<Document<'_>> {
    if raw.len() > MAX_BYTES {
        return Err(LIMIT.into());
    }
    Document::parse_with_options(
        raw,
        ParsingOptions {
            nodes_limit: 150_000,
            ..Default::default()
        },
    )
    .map_err(|_| INVALID.into())
}
pub(super) fn convert(raw: &str, source: Option<&str>, report: &mut Report) -> Result<Plan> {
    let xml = parse_xml(raw)?;
    let root = xml.root_element();
    if !root.has_tag_name((W, "definitions")) {
        return Err(INVALID.into());
    }
    let mut index = Index {
        values: BTreeMap::new(),
    };
    for n in root.descendants().filter(Xml::is_element) {
        let Some(name) = n.attribute("name") else {
            continue;
        };
        if n.parent_element()
            .is_some_and(|p| p.has_tag_name((W, "definitions")) || p.has_tag_name((X, "schema")))
        {
            index
                .values
                .insert((namespace(n), n.tag_name().name(), name), n);
        }
    }
    let mut items = Vec::new();
    let mut budget = MAX_BYTES;
    let mut entries = 0;
    let mut operations = std::collections::HashMap::new();
    for op in root
        .descendants()
        .filter(|n| n.has_tag_name((W, "operation")))
    {
        if let Some(parent) = op
            .parent_element()
            .filter(|p| p.has_tag_name((W, "portType")))
            && let Some(name) = op.attribute("name")
        {
            operations.insert((parent.id(), name), op);
        }
    }
    for service in root
        .descendants()
        .filter(|n| n.has_tag_name((W, "service")))
    {
        let service_name = service.attribute("name").ok_or(INVALID)?;
        entries += 1;
        let mut ports = Vec::new();
        for port in service.children().filter(|n| n.has_tag_name((W, "port"))) {
            entries += 1;
            if entries > collection::MAX_ENTRIES {
                return Err(LIMIT.into());
            }
            let Some(binding) = index.find(port, "binding", "binding") else {
                report.warn("reference", service_name);
                continue;
            };
            let Some(port_type) = index.find(binding, "type", "portType") else {
                report.warn("reference", service_name);
                continue;
            };
            let Some(address) = port.children().find(|n| {
                n.tag_name().name() == "address"
                    && matches!(n.tag_name().namespace(), Some(S11 | S12))
            }) else {
                continue;
            };
            let ns = address.tag_name().namespace().unwrap();
            let raw_url = address.attribute("location").ok_or(INVALID)?;
            let url = source
                .and_then(|s| url::Url::parse(s).ok())
                .and_then(|u| u.join(raw_url).ok())
                .map_or_else(|| raw_url.to_owned(), |u| u.to_string());
            let url = public::address(&url, None, "", report, service_name);
            let mut ops = Vec::new();
            for op in binding
                .children()
                .filter(|n| n.has_tag_name((W, "operation")))
            {
                let name = op.attribute("name").ok_or(INVALID)?;
                entries += 1;
                if entries > collection::MAX_ENTRIES {
                    return Err(LIMIT.into());
                }
                let Some(&def) = operations.get(&(port_type.id(), name)) else {
                    report.warn("reference", name);
                    continue;
                };
                let action = child(op, ns, "operation")
                    .and_then(|n| n.attribute("soapAction"))
                    .unwrap_or("");
                if action.chars().any(|c| c.is_control() || c == '"') {
                    return Err(INVALID.into());
                }
                let action_required = ns == S11 && !action.is_empty()
                    || child(op, ns, "operation")
                        .and_then(|n| n.attribute("soapActionRequired"))
                        .is_some_and(|v| matches!(v, "true" | "1"));
                let mime = if ns == S11 {
                    "text/xml"
                } else {
                    "application/soap+xml"
                };
                let version = if ns == S11 { "1.1" } else { "1.2" };
                let mut headers = vec![
                    json!({"name":"Content-Type","value":if ns==S11{"text/xml; charset=utf-8".into()}else{format!("application/soap+xml; charset=utf-8; action=\"{action}\"")}}),
                ];
                if ns == S11 {
                    headers.push(json!({"name":"SOAPAction","value":format!("\"{action}\"")}));
                }
                let body = schema::envelope(
                    &index,
                    (def, op),
                    "input",
                    name,
                    version,
                    &mut budget,
                    report,
                )?;
                let examples = if child(def, W, "output").is_some() {
                    let output = schema::envelope(
                        &index,
                        (def, op),
                        "output",
                        &format!("{name}Response"),
                        version,
                        &mut budget,
                        report,
                    )?;
                    vec![json!({"name":name,"status":200,"contentType":mime,"body":output})]
                } else {
                    vec![json!({"name":name,"status":202,"body":""})]
                };
                let port_name = port.attribute("name").ok_or(INVALID)?;
                let operation_id = format!(
                    "{{{}}}{service_name}/{port_name}/{name}",
                    namespace(service)
                );
                let spec_headers: Vec<_> = headers.iter().map(|h| h["name"].clone()).collect();
                let meta = json!({"name":name,"method":"POST","url":url,"specPath":url,"operationId":operation_id,
                    "specKind":"wsdl","specHeaders":spec_headers,"headers":headers,"body":{"type":"xml","text":body},
                    "examples":examples,"soap":{"version":version,"action":action,"actionRequired":action_required,"operation":name}});
                ops.push(Node {
                    meta,
                    children: None,
                });
            }
            ports.push(Node {
                meta: json!({"name":port.attribute("name").ok_or(INVALID)?}),
                children: Some(ops),
            });
        }
        items.push(Node {
            meta: json!({"name":service_name}),
            children: Some(ports),
        });
    }
    if items.is_empty() {
        return Err(INVALID.into());
    }
    Ok(Plan {
        meta: json!({"name":root.attribute("name").or_else(||items[0].meta["name"].as_str()).ok_or(INVALID)?}),
        items,
        environments: vec![],
    })
}
