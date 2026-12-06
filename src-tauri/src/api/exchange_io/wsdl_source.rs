use super::super::exchange::wsdl::parse_xml;
use super::*;
use std::{collections::HashSet, path::Path};

const W: &str = "http://schemas.xmlsoap.org/wsdl/";
const X: &str = "http://www.w3.org/2001/XMLSchema";
#[derive(Clone, Hash, PartialEq, Eq)]
pub(super) struct Part {
    pub(super) url: Url,
    inherited_namespace: Option<String>,
}
pub(super) struct Bundle {
    text: String,
    insert: usize,
    base: Url,
    pending: Vec<Part>,
    visited: HashSet<Part>,
}
impl Bundle {
    pub(super) fn new(text: String, base: &Url) -> Result<Self> {
        let mut bundle = Self {
            text: String::new(),
            insert: 0,
            base: base.clone(),
            pending: vec![],
            visited: HashSet::from([Part {
                url: base.clone(),
                inherited_namespace: None,
            }]),
        };
        if text
            .trim_start_matches('\u{feff}')
            .trim_start()
            .starts_with('<')
        {
            let doc = parse_xml(&text)?;
            let root = doc.root_element();
            if root.has_tag_name((W, "definitions")) {
                bundle.scan(&doc, base, None)?;
                bundle.insert =
                    root.range().start + text[root.range()].rfind("</").ok_or(INVALID)?;
            }
        }
        bundle.text = text;
        Ok(bundle)
    }
    fn scan(
        &mut self,
        doc: &roxmltree::Document<'_>,
        base: &Url,
        inherited: Option<&str>,
    ) -> Result<()> {
        for n in doc.descendants().filter(|n| n.is_element()) {
            let path = match (n.tag_name().namespace(), n.tag_name().name()) {
                (Some(X), "include" | "import") => n.attribute("schemaLocation"),
                (Some(W), "import") => n.attribute("location"),
                _ => None,
            };
            if let Some(path) = path {
                let mut url = base.join(path).map_err(|_| INVALID)?;
                url.set_fragment(None);
                if url.scheme() != self.base.scheme()
                    || (url.scheme() != "file" && url.origin() != self.base.origin())
                    || url.host_str() != self.base.host_str()
                    || !url.username().is_empty()
                    || url.password().is_some()
                {
                    return Err(INVALID.into());
                }
                let inherited_namespace = if n.has_tag_name((X, "include")) {
                    n.ancestors()
                        .find(|p| p.has_tag_name((X, "schema")))
                        .and_then(|p| p.attribute("targetNamespace"))
                        .or(inherited)
                        .map(str::to_owned)
                } else {
                    None
                };
                let part = Part {
                    url,
                    inherited_namespace,
                };
                if self.visited.insert(part.clone()) {
                    self.pending.push(part);
                }
                if self.visited.len() > 64 {
                    return Err(INVALID.into());
                }
            }
        }
        Ok(())
    }
    pub(super) fn next(&mut self) -> Option<Part> {
        self.pending.pop()
    }
    pub(super) fn add(&mut self, part: String, source: &Part) -> Result<()> {
        if part.len() + self.text.len() > LIMIT {
            return Err(INVALID.into());
        }
        let doc = parse_xml(&part)?;
        let root = doc.root_element();
        if !root.has_tag_name((W, "definitions")) && !root.has_tag_name((X, "schema")) {
            return Err(INVALID.into());
        }
        self.scan(&doc, &source.url, source.inherited_namespace.as_deref())?;
        let mut xml = part[root.range()].to_owned();
        if root.has_tag_name((X, "schema"))
            && root.attribute("targetNamespace").is_none()
            && let Some(ns) = &source.inherited_namespace
        {
            let end = xml[1..]
                .find(|c: char| c.is_whitespace() || c == '/' || c == '>')
                .ok_or(INVALID)?
                + 1;
            xml.insert_str(
                end,
                &format!(" targetNamespace=\"{}\"", quick_xml::escape::escape(ns)),
            );
        }
        self.text.insert_str(self.insert, &xml);
        self.insert += xml.len();
        Ok(())
    }
    pub(super) fn finish(self) -> String {
        self.text
    }
}
fn file(path: &Path) -> Result<String> {
    let f = fs::File::open(path).map_err(disk)?;
    if !f.metadata().map_err(disk)?.is_file() {
        return Err(INVALID.into());
    }
    let mut s = String::new();
    f.take(LIMIT as u64 + 1)
        .read_to_string(&mut s)
        .map_err(|_| INVALID)?;
    if s.len() > LIMIT {
        return Err(INVALID.into());
    }
    Ok(s)
}
pub(super) fn read(path: &Path) -> Result<String> {
    let path = path.canonicalize().map_err(disk)?;
    let base = Url::from_file_path(&path).map_err(|_| INVALID)?;
    let root = path.parent().ok_or(INVALID)?;
    let mut bundle = Bundle::new(file(&path)?, &base)?;
    while let Some(next) = bundle.next() {
        // A selected WSDL grants access to schemas below its directory, including nested imports.
        let p = next.url.to_file_path().map_err(|_| INVALID)?;
        if !next
            .url
            .path()
            .starts_with(base.join(".").map_err(|_| INVALID)?.path())
        {
            return Err(INVALID.into());
        }
        let p = p.canonicalize().map_err(disk)?;
        if !p.starts_with(root) {
            return Err(INVALID.into());
        }
        bundle.add(file(&p)?, &next)?;
    }
    Ok(bundle.finish())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wsdl_local_relative_imports_stay_within_selected_directory() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("catalog.wsdl");
        let text = format!(
            r#"<w:definitions xmlns:w="{W}"><x:schema xmlns:x="{X}" targetNamespace="urn:catalog"><x:include schemaLocation="schemas/common.xsd"/></x:schema></w:definitions>"#
        );
        fs::write(&root, &text).unwrap();
        fs::create_dir(dir.path().join("schemas")).unwrap();
        fs::write(
            dir.path().join("schemas/common.xsd"),
            format!(r#"<x:schema xmlns:x="{X}"><x:element name="item"/></x:schema>"#),
        )
        .unwrap();
        let combined = read(&root).unwrap();
        let doc = parse_xml(&combined).unwrap();
        let elem = doc
            .descendants()
            .find(|n| n.attribute("name") == Some("item"))
            .unwrap();
        assert_eq!(
            elem.parent_element().unwrap().attribute("targetNamespace"),
            Some("urn:catalog")
        );
        fs::write(&root, text.replace("schemas/common.xsd", "../outside.xsd")).unwrap();
        assert!(read(&root).is_err());
    }
    #[test]
    fn wsdl_remote_imports_cannot_change_origin() {
        let base = Url::parse("https://service.invalid/catalog.wsdl").unwrap();
        let text = format!(
            r#"<w:definitions xmlns:w="{W}"><w:import location="https://other.invalid/a.wsdl"/></w:definitions>"#
        );
        assert!(Bundle::new(text, &base).is_err());
    }
}
