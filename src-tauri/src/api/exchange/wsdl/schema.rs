use super::*;
use std::fmt::Write;
const DEPTH: usize = 24;
pub(super) fn envelope(
    index: &Index<'_>,
    (op, binding): (Xml<'_, '_>, Xml<'_, '_>),
    direction: &str,
    name: &str,
    version: &str,
    budget: &mut usize,
    report: &mut Report,
) -> Result<String> {
    let ns = if version == "1.1" {
        "http://schemas.xmlsoap.org/soap/envelope/"
    } else {
        "http://www.w3.org/2003/05/soap-envelope"
    };
    let mut text =
        format!("<soap:Envelope xmlns:soap=\"{ns}\">\n  <soap:Header/>\n  <soap:Body>\n");
    let message = child(op, W, direction).and_then(|n| index.find(n, "message", "message"));
    if message.is_none()
        && let Some(endpoint) = child(op, W, direction)
    {
        report.warn("reference", endpoint.attribute("message").unwrap_or(name));
    }
    let mut writer = Writer {
        index,
        report,
        budget,
        text: &mut text,
    };
    let binding_body = child(binding, W, direction)
        .and_then(|d| child(d, if version == "1.1" { S11 } else { S12 }, "body"));
    let wrapper_ns = binding_body
        .and_then(|body| body.attribute("namespace"))
        .unwrap_or_else(|| namespace(op));
    let included_parts = binding_body.and_then(|body| body.attribute("parts"));
    let parts: Vec<_> = message
        .into_iter()
        .flat_map(|n| n.children())
        .filter(|n| n.has_tag_name((W, "part")))
        .filter(|n| {
            included_parts.is_none_or(|parts| {
                parts
                    .split_whitespace()
                    .any(|p| Some(p) == n.attribute("name"))
            })
        })
        .collect();
    let rpc = parts.iter().all(|n| n.attribute("element").is_none());
    if rpc {
        writer.open(name, wrapper_ns, "", 3)?;
    }
    for part in parts {
        if let Some(elem) = index.find(part, "element", "element") {
            writer.element(elem, 3, "")?;
        } else if let Some(qname) = part.attribute("element") {
            writer.report.warn("reference", qname);
            let (ns, local) = qualified(part, qname);
            writer.open(local, ns, "", 3)?;
            writer.close(local, 3)?;
        } else if let Some(el) = part.attribute("name") {
            writer.open(el, "", wrapper_ns, 4)?;
            writer.children(part, 4, "")?;
            writer.close(el, 4)?;
        }
    }
    if rpc {
        writer.close(name, 3)?;
    }
    text.push_str("  </soap:Body>\n</soap:Envelope>");
    *budget = budget.checked_sub(text.len()).ok_or(LIMIT)?;
    Ok(text)
}
struct Writer<'a, 'd> {
    index: &'a Index<'d>,
    report: &'a mut Report,
    budget: &'a mut usize,
    text: &'a mut String,
}
impl Writer<'_, '_> {
    fn open(&mut self, name: &str, ns: &str, parent: &str, depth: usize) -> Result<()> {
        if name.is_empty()
            || name.contains(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '-' | '.')))
        {
            return Err(INVALID.into());
        }
        if self.text.len() > 1024 * 1024 || self.text.len() > *self.budget {
            return Err(LIMIT.into());
        }
        let declaration = if ns == parent {
            String::new()
        } else {
            format!(" xmlns=\"{}\"", quick_xml::escape::escape(ns))
        };
        writeln!(self.text, "{}<{name}{declaration}>", "  ".repeat(depth)).unwrap();
        Ok(())
    }
    fn close(&mut self, name: &str, depth: usize) -> Result<()> {
        writeln!(self.text, "{}</{name}>", "  ".repeat(depth)).unwrap();
        Ok(())
    }
    fn element(&mut self, n: Xml<'_, '_>, depth: usize, parent: &str) -> Result<()> {
        let resolved = self.index.find(n, "ref", "element").unwrap_or(n);
        let Some(name) = resolved.attribute("name") else {
            return Ok(());
        };
        let schema = resolved.ancestors().find(|p| p.has_tag_name((X, "schema")));
        let ns = if resolved.parent_element() == schema
            || resolved
                .attribute("form")
                .or_else(|| schema.and_then(|s| s.attribute("elementFormDefault")))
                == Some("qualified")
        {
            namespace(resolved)
        } else {
            ""
        };
        if n.attribute("minOccurs") == Some("0") {
            writeln!(self.text, "{}<!-- optional -->", "  ".repeat(depth)).unwrap();
        }
        self.open(name, ns, parent, depth)?;
        self.children(resolved, depth, ns)?;
        self.close(name, depth)
    }
    fn children(&mut self, n: Xml<'_, '_>, depth: usize, ns: &str) -> Result<()> {
        let complex =
            child(n, X, "complexType").or_else(|| self.index.find(n, "type", "complexType"));
        if let Some(complex) = complex
            && depth < DEPTH
        {
            for el in complex.descendants().filter(|el| {
                el.has_tag_name((X, "element"))
                    && el
                        .ancestors()
                        .skip(1)
                        .find(|p| p.has_tag_name((X, "complexType")))
                        == Some(complex)
            }) {
                self.element(el, depth + 1, ns)?;
            }
        } else {
            if depth >= DEPTH {
                self.report
                    .warn("reference", n.attribute("name").unwrap_or("schema"));
            }
            writeln!(self.text, "{}?", "  ".repeat(depth + 1)).unwrap();
        }
        Ok(())
    }
}
