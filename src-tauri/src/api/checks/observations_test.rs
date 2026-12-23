use super::*;
use crate::api::http::model::{Header, Sent};
use serde_json::json;

fn rule(target: &str, selector: &str, op: &str, expected: &str) -> Rule {
    Rule {
        target: target.into(),
        selector: selector.into(),
        op: op.into(),
        expected: expected.into(),
        ..Default::default()
    }
}

#[test]
fn tcp_values_are_bounded_and_match_the_evaluated_representation() {
    let long = "받음".repeat(80);
    let document = json!({"r": ["", "0"], "long": long, "empty": ""});
    let rules = [
        rule("field", "r", "lengthGt", "1"),
        rule("field", "r", "missing", ""),
        rule("field", "empty", "eq", ""),
        rule("field", "absent", "missing", ""),
        rule("field", "long", "eq", &long),
        rule("hex", "0:1", "eq", "FF"),
        rule("hex", "1:1", "missing", ""),
        rule("hex", "0:0", "missing", ""),
    ];
    let result = serde_json::to_value(tcp_observed(
        &rules,
        None,
        Some(&document),
        &[10],
        1.0,
        Some(false),
    ))
    .unwrap();
    assert_eq!(result[0]["detail"]["actual"], "2");
    assert_eq!(result[0]["passed"], true);
    assert_eq!(result[1]["detail"]["state"], "present");
    assert_eq!(result[1]["passed"], false);
    assert_eq!(result[2]["detail"]["actual"], "");
    assert_eq!(result[2]["passed"], true);
    assert_eq!(result[3]["detail"]["state"], "missing");
    assert_eq!(result[3]["passed"], true);
    for key in ["actual", "expected"] {
        let value = result[4]["detail"][key].as_str().unwrap();
        assert!(value.len() <= 259 && value.ends_with('…'));
    }
    assert_eq!(result[4]["passed"], true);
    assert_eq!(result[5]["detail"]["actual"], "0A");
    assert_eq!(result[5]["passed"], false);
    assert_eq!(result[6]["passed"], true);
    assert_eq!(result[7]["passed"], false);
    assert_eq!(result[7]["detail"]["state"], "unavailable");
}

#[test]
fn schema_observations_identify_validation_and_configuration_failures() {
    let r = response(r#"{"items":[1]}"#);
    let rules = [rule("schema", "", "", "")];
    for (schema, expected_state, passes) in [
        (json!({"2XX":{"type":"object"}}), "schemaValid", true),
        (json!({"201":{"type":"array"}}), "schemaInvalid", false),
        (json!({"201":{"type":false}}), "schemaUnreadable", false),
        (Value::Null, "schemaMissing", false),
    ] {
        let out = serde_json::to_value(http_observed(&rules, &r, &schema, Some(&Masks::default())))
            .unwrap();
        assert_eq!(out[0]["passed"], passes);
        assert_eq!(out[0]["detail"]["state"], expected_state);
        assert!(out[0]["detail"].get("actual").is_none());
    }
}

fn response(body: &str) -> Response {
    Response {
        oauth: None,
        issued: None,
        raw_headers: Default::default(),
        status: 201,
        reason: String::new(),
        elapsed_ms: 4.5,
        size: body.len() as u64,
        truncated: false,
        body_base64: STANDARD.encode(body),
        decoded: false,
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
    }
}

#[test]
fn http_exposes_safe_metadata_without_copying_secret_headers_or_resolved_variables() {
    let mut res = response(r#"{"order":"R17"}"#);
    res.raw_headers
        .insert("set-cookie", "session=fixture-marker".parse().unwrap());
    res.headers.push(Header {
        name: "set-cookie".into(),
        value: "••••".into(),
    });
    let mut variable = rule("jsonPath", "$.order", "eq", "R17");
    variable.private_expected = true;
    let rules = [
        rule("header", "set-cookie", "contains", "fixture-marker"),
        variable,
        rule("status", "", "eq", "200"),
        rule("time", "", "lt", "5"),
        rule("header", "invalid header", "missing", ""),
        rule("header", "x-absent", "missing", ""),
    ];
    let result = serde_json::to_value(http_observed(
        &rules,
        &res,
        &Value::Null,
        Some(&Masks::default()),
    ))
    .unwrap();
    for i in 0..2 {
        assert_eq!(result[i]["passed"], true);
        assert_eq!(result[i]["detail"]["state"], "masked");
        assert_eq!(result[i]["detail"]["expected"], "••••");
        assert!(result[i]["detail"].get("actual").is_none());
    }
    assert!(!result.to_string().contains("fixture-marker"));
    assert!(!result.to_string().contains("R17"));
    assert_eq!(result[2]["detail"]["actual"], "201");
    assert_eq!(result[2]["passed"], false);
    assert_eq!(result[3]["detail"]["actual"], "4.5");
    assert_eq!(result[3]["passed"], true);
    assert_eq!(result[4]["detail"]["state"], "unavailable");
    assert_eq!(result[4]["passed"], false);
    assert_eq!(result[5]["detail"]["state"], "missing");
    assert_eq!(result[5]["passed"], true);
    let batch = serde_json::to_value(http_observed(&rules, &res, &Value::Null, None)).unwrap();
    assert!(
        batch
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c.get("detail").is_none())
    );
}

#[test]
fn private_frames_and_sensitive_siblings_cannot_disclose_body_values() {
    let rules = [
        rule("body", "", "contains", "fixture-marker"),
        rule("size", "", "gt", "0"),
    ];
    let wire = b"fixture-marker";
    let tcp = serde_json::to_value(tcp_observed(
        &rules,
        Some("fixture-marker"),
        None,
        wire,
        1.0,
        Some(true),
    ))
    .unwrap();
    assert_eq!(tcp[0]["passed"], true);
    assert!(!tcp.to_string().contains("fixture-marker"));
    assert_eq!(tcp[1]["detail"]["actual"], wire.len().to_string());
    let r = response(r#"{"privateKey":"fixture-marker","code":"visible"}"#);
    let http = serde_json::to_value(http_observed(
        &rules,
        &r,
        &Value::Null,
        Some(&Masks::default()),
    ))
    .unwrap();
    assert_eq!(http[0]["detail"]["state"], "masked");
    assert!(!http.to_string().contains("fixture-marker"));
    let truncated = Response {
        truncated: true,
        ..r
    };
    let rule = rule("jsonPath", "$.code", "missing", "");
    let unavailable = serde_json::to_value(http_observed(
        &[rule],
        &truncated,
        &Value::Null,
        Some(&Masks::default()),
    ))
    .unwrap();
    assert_eq!(unavailable[0]["detail"]["state"], "unavailable");
    assert_eq!(unavailable[0]["passed"], false);
}

#[test]
fn a_value_is_hidden_only_where_it_holds_a_secret_the_request_used() {
    let known = Masks::default().known([zeroize::Zeroizing::new("fixture key+1".to_owned())]);
    let r =
        response(r#"{"echo":"fixture key+1","link":"/next?k=fixture%20key%2B1","code":"visible"}"#);
    let rules = [
        rule("jsonPath", "$.code", "eq", "visible"),
        rule("jsonPath", "$.echo", "exists", ""),
        rule("jsonPath", "$.echo", "contains", "fixture"),
        rule("jsonPath", "$.link", "contains", "/next"),
        rule("jsonPath", "$.code", "eq", "fixture key+1"),
    ];
    let out = serde_json::to_value(http_observed(&rules, &r, &Value::Null, Some(&known))).unwrap();
    // The request used a secret, and a value that does not hold it is still shown.
    assert_eq!(out[0]["detail"]["expected"], "visible");
    assert_eq!(out[0]["detail"]["actual"], "visible");
    assert_eq!(out[1]["detail"]["state"], "present");
    // A rule whose value holds the secret hides what it was compared with as well.
    assert_eq!(out[2]["detail"]["state"], "masked");
    assert_eq!(out[2]["detail"]["expected"], "••••");
    assert_eq!(out[3]["detail"]["state"], "masked");
    assert_eq!(out[4]["detail"]["expected"], "••••");
    assert!(!out.to_string().contains("fixture key"));
    assert!(!out.to_string().contains("fixture%20key"));

    assert!(discloses(&known, &r));
    assert!(!discloses(&known, &response(r#"{"code":"visible"}"#)));
    assert!(!discloses(&Masks::default(), &r));
    let mut header = response("{}");
    header
        .raw_headers
        .insert("x-echo", "fixture key+1".parse().unwrap());
    assert!(discloses(&known, &header));
    let cut = Response {
        truncated: true,
        ..response("")
    };
    assert!(discloses(&known, &cut));
}
