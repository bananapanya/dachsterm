use super::*;
use serde_json::json;

#[test]
fn jsonpath_handles_nested_fields_filters_quotes_wildcards_indices() {
    let doc = json!({"books":[{"kind":"x","id":1},{"kind":"y","id":2}],"quoted.key":{"id":3}});
    for (expr, id) in [
        ("$.books[?(@.kind=='y')].id", 2),
        ("$..id", 1),
        ("$.books[*].id", 1),
        ("$[\"quoted.key\"].id", 3),
        ("$.books[1].id", 2),
    ] {
        assert_eq!(
            json::first(&doc, expr).and_then(Value::as_i64),
            Some(id),
            "{expr}"
        );
    }
    assert!(json::first(&doc, "$.missing").is_none());
    assert!(json::lookup(&doc, "$.missing").unwrap().is_none());
    assert!(json::lookup(&doc, "$.missing[").is_err());
    assert!(json::first(&doc, "$invalid").is_none());
}

#[test]
fn xpath_selects_text_attributes_and_descendants_in_order() {
    let doc =
        xml::Document::parse("<r><g><i t='a'>한<b>글</b></i><i t='b'>X&amp;Y</i></g></r>").unwrap();
    for (expr, want) in [
        ("/r/g/i[2]/text()", "X&Y"),
        ("//i[@t='a']", "한글"),
        ("/r/*/i[1]/@t", "a"),
        ("//i/text()", "한"),
        ("//b/../@t", "a"),
    ] {
        assert_eq!(doc.first(expr).as_deref(), Some(want), "{expr}");
    }
    assert!(xml::Document::parse("<r><b></r>").is_none());
    assert!(xml::Document::parse("<!DOCTYPE r><r/>").is_none());
    assert!(doc.lookup("//missing").unwrap().is_none());
    assert!(doc.lookup("//missing[broken").is_err());
    assert_eq!(
        xml::Document::parse("<p>a<q/>b</p>")
            .unwrap()
            .first("/p/text()[2]")
            .as_deref(),
        Some("b")
    );
}

#[test]
fn extraction_uses_raw_headers_cookies_and_preserves_failed_values() {
    use crate::api::http::model::Sent;
    let mut raw_headers = HeaderMap::new();
    raw_headers.insert(SET_COOKIE, "sid=test; HttpOnly".parse().unwrap());
    raw_headers.insert("x-token", "header".parse().unwrap());
    let mut response = Response {
        raw_headers,
        status: 201,
        reason: String::new(),
        elapsed_ms: 0.,
        size: 18,
        truncated: false,
        decoded: false,
        oauth: None,
        issued: None,
        body_base64: STANDARD.encode(br#"{"hello":"world"}"#),
        headers: vec![],
        sent: Sent {
            method: "GET".into(),
            url: String::new(),
            headers: vec![],
            body: String::new(),
        },
        timeline: vec![],
        tls_unverified: false,
        cookie_error: None,
    };
    let rules: Vec<Rule> = [
        ("jsonPath", "$.hello"),
        ("header", "X-Token"),
        ("cookie", "sid"),
        ("status", ""),
        ("regex", "(orld)"),
        ("jsonPath", "$.missing"),
    ]
    .map(|(source, expr)| Rule {
        source: source.into(),
        expression: expr.into(),
        name: "v".into(),
        scope: "runtime".into(),
        enabled: true,
    })
    .into();
    let mut values = Vec::new();
    assert_eq!(
        apply(&rules, &response, |_, v| {
            values.push(v.to_owned());
            Ok(())
        })
        .len(),
        1
    );
    assert_eq!(values, ["world", "header", "test", "201", "orld"]);
    response.truncated = true;
    assert_eq!(
        apply(&rules[..1], &response, |_, _| panic!(
            "partial body must not overwrite a variable"
        ))
        .len(),
        1
    );
}
