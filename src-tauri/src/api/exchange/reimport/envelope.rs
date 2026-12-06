use super::*;
use crate::api::{
    mutations::reclaimable,
    soap::{SOAP11, SOAP12},
};
use quick_xml::{Reader, events::Event};

// Keep user edits, formatting, comments and example text byte-for-byte. Only namespace
// declarations are eligible for replacement when a WSDL binding changes SOAP version.
fn replace_namespace(text: &[u8], from: &str, to: &str) -> Result<Option<Vec<u8>>> {
    let mut xml = Reader::from_reader(text);
    let mut result = Vec::new();
    let mut copied = 0;
    loop {
        match xml.read_event().map_err(|_| INVALID)? {
            Event::Start(e) | Event::Empty(e) => {
                for attribute in e.attributes() {
                    let a = attribute.map_err(|_| INVALID)?;
                    let key = a.key.as_ref();
                    if !(key == "xmlns" || key.starts_with("xmlns:")) || a.value.as_ref() != from {
                        continue;
                    }
                    // The slice reader borrows attribute values from its source. Verify the
                    // source range before copying, so a parser change cannot corrupt the body.
                    let at = (a.value.as_ptr() as usize)
                        .checked_sub(text.as_ptr() as usize)
                        .ok_or(INVALID)?;
                    let end = at.checked_add(from.len()).ok_or(INVALID)?;
                    if at < copied || text.get(at..end) != Some(from.as_bytes()) {
                        return Err(INVALID.into());
                    }
                    result.extend_from_slice(&text[copied..at]);
                    result.extend_from_slice(to.as_bytes());
                    copied = end;
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    if copied == 0 {
        return Ok(None);
    }
    result.extend_from_slice(&text[copied..]);
    Ok(Some(result))
}

pub(super) fn migrate(
    writes: &mut Writes,
    root: &Path,
    relative: &str,
    old: &Value,
    next: &mut Value,
) -> Result<()> {
    let (from, to) = match (
        old["soap"]["version"].as_str(),
        next["soap"]["version"].as_str(),
    ) {
        (Some("1.1"), Some("1.2")) => (SOAP11, SOAP12),
        (Some("1.2"), Some("1.1")) => (SOAP12, SOAP11),
        _ => return Ok(()),
    };
    if let Some(text) = next["body"]["text"].as_str() {
        if let Some(updated) = replace_namespace(text.as_bytes(), from, to)? {
            next["body"]["text"] = String::from_utf8(updated).map_err(|_| INVALID)?.into();
        }
        return Ok(());
    }
    let req = files::resolve(root, relative)?;
    let Some(side) = files::body_path(&req, old)? else {
        return Ok(());
    };
    let source = content(&side)?.ok_or(INVALID)?;
    let Some(updated) = replace_namespace(&source, from, to)? else {
        return Ok(());
    };
    let (parent, _) = relative.rsplit_once('/').unwrap_or(("", relative));
    let file = side.file_name().and_then(|v| v.to_str()).ok_or(INVALID)?;
    let previous = if parent.is_empty() {
        file.into()
    } else {
        format!("{parent}/{file}")
    };
    if reclaimable(&req, &side) {
        writes.patch(&previous, Some(source), updated)
    } else {
        // A manual/shared sidecar remains available to its other owners with its original envelope.
        let stem = relative.strip_suffix(".req.json").ok_or(INVALID)?;
        let path = unique(writes, root, &format!("{stem}.body.xml"), ".xml")?;
        next["body"]["file"] = path.rsplit('/').next().ok_or(INVALID)?.into();
        writes.patch(&path, None, updated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wsdl_version_change_keeps_custom_body_headers_and_other_sidecar_owners() {
        let tmp = tempfile::tempdir().unwrap();
        let canonical = files::canonical_root(tmp.path()).unwrap();
        let root = canonical.as_path();
        collection::create(root, "SOAP").unwrap();
        let text = format!(
            "<s:Envelope xmlns:s='{SOAP11}'><s:Header><n xmlns='urn:custom'>keep</n></s:Header><s:Body>{SOAP11}</s:Body></s:Envelope>"
        );
        fs::write(root.join("shared.body.xml"), &text).unwrap();
        let doc = json!({"name":"A","method":"POST","url":"http://localhost","soap":{"version":"1.1","action":"old","headers":"<n/>","security":"digest","passwordVariable":"ws_pass"},"body":{"type":"xml","file":"shared.body.xml"}});
        for p in ["A.req.json", "B.req.json"] {
            files::write_json(&root.join(p), &doc, false).unwrap();
        }
        let mut next = merge(
            &doc,
            &json!({"soap":{"version":"1.2","action":"updated","operation":"A"},"url":"http://localhost/v2","method":"POST"}),
        );
        let mut writes = Writes::new();
        migrate(&mut writes, root, "A.req.json", &doc, &mut next).unwrap();
        writes.commit(root).unwrap();
        let updated =
            fs::read_to_string(root.join(next["body"]["file"].as_str().unwrap())).unwrap();
        assert_eq!(updated, text.replacen(SOAP11, SOAP12, 1));
        assert_eq!(
            fs::read_to_string(root.join("shared.body.xml")).unwrap(),
            text
        );
        assert_eq!(next["soap"]["action"], "updated");
        assert_eq!(next["soap"]["headers"], "<n/>");
        assert_eq!(next["soap"]["passwordVariable"], "ws_pass");
    }
}
