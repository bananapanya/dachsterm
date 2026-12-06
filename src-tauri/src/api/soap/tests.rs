use super::*;
use serde_json::json;

#[test]
fn ws_security_digest_uses_nonce_created_and_utf8_password() {
    let secret = uuid::Uuid::new_v4().to_string();
    let mut request:RequestInput=serde_json::from_value(json!({
        "method":"POST","body":{"type":"xml","text":format!(r#"<s:Envelope xmlns:s="{SOAP12}"><s:Header/><s:Body><ping/></s:Body></s:Envelope>"#)},
        "soap":{"version":"1.2","security":"digest","username":"a&b","action":"urn:ping","timestamp":true,"headers":"<trace/>"}
    })).unwrap();
    let soap = request.soap.take().unwrap();
    apply(&mut request, soap, &secret).unwrap();
    assert_eq!(operation(&request.body.text).as_deref(), Some("ping"));
    assert!(request.masks.body);
    assert!(
        request
            .headers
            .iter()
            .any(|f| f.name == "Content-Type" && f.value.contains("action=\"urn:ping\""))
    );
    assert!(!request.body.text.contains(&secret));
    let parsed = doc(&request.body.text).unwrap();
    let token = parsed
        .descendants()
        .find(|n| n.has_tag_name((WSS, "UsernameToken")))
        .unwrap();
    let value = |ns, name| {
        token
            .children()
            .find(|n| n.has_tag_name((ns, name)))
            .unwrap()
            .text()
            .unwrap()
    };
    assert_eq!(value(WSS, "Username"), "a&b");
    let digest = Sha1::new()
        .chain_update(STANDARD.decode(value(WSS, "Nonce")).unwrap())
        .chain_update(value(WSU, "Created"))
        .chain_update(secret)
        .finalize();
    assert_eq!(value(WSS, "Password"), STANDARD.encode(digest));
    assert!(has_password(&request.body.text));
    assert!(
        parsed
            .descendants()
            .any(|n| n.has_tag_name((WSU, "Expires")))
    );
    assert!(parsed.descendants().any(|n| n.has_tag_name("trace")));
}

#[test]
fn password_text_is_escaped_and_marked_private() {
    let secret = format!("{}<&", uuid::Uuid::new_v4());
    let mut request:RequestInput=serde_json::from_value(json!({
        "body":{"type":"xml","text":format!(r#"<s:Envelope xmlns:s="{SOAP11}"><s:Body/></s:Envelope>"#)},
        "soap":{"version":"1.1","security":"text","username":"user","action":"urn:demo"}
    })).unwrap();
    let soap = request.soap.take().unwrap();
    apply(&mut request, soap, &secret).unwrap();
    assert!(request.masks.body && has_password(&request.body.text));
    assert!(
        request
            .headers
            .iter()
            .any(|h| h.name == "SOAPAction" && h.value == "\"urn:demo\"")
    );
    assert_eq!(
        doc(&request.body.text)
            .unwrap()
            .descendants()
            .find(|n| n.has_tag_name((WSS, "Password")))
            .unwrap()
            .text(),
        Some(secret.as_str())
    );
    assert!(!has_password("<w:Password>{{credential}}</w:Password>"));
    assert_eq!(operation("<Body><Fault/></Body>"), None);
}

#[test]
fn xpath_unprefixed_steps_match_local_names_and_prefixed_steps_resolve_aliases() {
    let tree = crate::api::extraction::xml::Document::parse(
        r#"<r xmlns:a="urn:1" xmlns:b="urn:1"><a:x><y xmlns="urn:2">found</y></a:x></r>"#,
    )
    .unwrap();
    assert_eq!(tree.first("/r/b:x/y").as_deref(), Some("found"));
    assert_eq!(tree.first("//x/y").as_deref(), Some("found"));
    assert!(tree.first("//a:y").is_none());
}
