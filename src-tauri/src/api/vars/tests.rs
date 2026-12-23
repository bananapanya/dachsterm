use super::*;
use serde_json::{Value, json};

fn binding(value: &str, source: &str, secret: bool) -> Binding {
    Binding {
        value: value.into(),
        source: source.into(),
        secret,
    }
}
fn input(data: Value) -> RequestInput {
    serde_json::from_value(data).unwrap()
}

#[test]
fn recursion_precedence_and_limits() {
    let req = input(
        json!({"variables":[{"name":"v","value":"local"},{"name":"r","value":"shadow"}],
        "preRequest":[{"name":"s","value":"{{r}} {{v}}"}]}),
    );
    let mut bindings = Bindings::new();
    bindings.insert("v".into(), binding("collection", "collection", false));
    bindings.insert("r".into(), binding("{{literal}}", "runtime", true));
    bindings.insert("cycle".into(), binding("{{other}}", "folder", false));
    bindings.insert("other".into(), binding("{{cycle}}", "environment", false));
    for i in 0..12 {
        bindings.insert(
            i.to_string(),
            binding(&format!("{{{{{}}}}}", i + 1), "global", false),
        );
    }
    let mut eval = Resolver::new(bindings, &req, Path::new("."), true);
    let val = eval.render("{{s}}").unwrap();
    assert!(val.secret);
    assert_eq!(val.text, "{{literal}} local");
    for raw in ["{{cycle}}", "{{missing}}", "{{0}}", "{{unfinished"] {
        assert!(eval.render(raw).is_err(), "{raw}");
    }
}

#[test]
fn dynamic_values_cache_arguments_and_sign_resolved_body() {
    let req = input(json!({"body":{"type":"json","text":"[\"{{$uuid}}\"]"}}));
    let mut b = Bindings::new();
    b.insert("key".into(), binding("two words'", "environment", true));
    let mut eval = Resolver::new(b, &req, Path::new("."), true);
    let body = eval.render("{{$body}}").unwrap();
    let id = eval.render("{{$uuid}}").unwrap().text;
    assert!(body.text.contains(&id));
    assert_ne!(eval.render("{{$uuid #2}}").unwrap().text, id);
    let signature = eval.render("{{$hmacSha256 {{key}} '{{$body}}'}}").unwrap();
    assert!(signature.secret);
    assert_eq!(signature.text.len(), 64);
    assert_eq!(
        eval.render("{{$base64 '{{key}}'}}").unwrap().text,
        "dHdvIHdvcmRzJw=="
    );
    assert_eq!(
        eval.render("{{$randomPick '일 이'}}").unwrap().text,
        "일 이"
    );
    assert_eq!(eval.render("{{$randomPick '#2'}}").unwrap().text, "#2");
    assert_eq!(eval.render("{{$randomInt -5 -5}}").unwrap().text, "-5");
    assert_eq!(eval.render("{{$randomHex 17}}").unwrap().text.len(), 17);
    assert!(eval.render("{{$randomInt 2 1}}").is_err());
    eval.now = "2024-03-01T00:00:00+00:00[UTC]".parse().unwrap();
    assert_eq!(
        eval.render("{{$now 'yyyyMMdd HH:mm:ss.SSS' -1d tz='Asia/Seoul'}}")
            .unwrap()
            .text,
        "20240229 09:00:00.000"
    );
    assert_eq!(
        eval.render("{{$now 'yyyy-MM' +1M}}").unwrap().text,
        "2024-04"
    );
}

#[test]
fn preview_never_advances_sequences_or_displays_derived_secrets() {
    let req = input(json!({}));
    let root = tempfile::tempdir().unwrap();
    let mut b = Bindings::new();
    b.insert("key".into(), binding("opaque", "environment", true));
    let p = preview(
        b,
        &req,
        root.path(),
        "😀{{$seq 3 key='abc'}}/{{$base64 '{{key}}'}}",
    )
    .unwrap();
    assert_eq!(p.tokens[0].start, 2);
    assert_eq!(p.tokens[0].value, "001");
    assert_eq!(p.tokens[1].value, "••••");
    assert!(!root.path().join("sequences.json").exists());
    let p = preview(
        Bindings::new(),
        &req,
        root.path(),
        "{{$seq 3}}-{{$seq 3 #2}}-{{$seq 3}}",
    )
    .unwrap();
    assert_eq!(
        p.tokens
            .iter()
            .map(|t| t.value.as_str())
            .collect::<Vec<_>>(),
        ["001", "002", "001"]
    );
    let mut eval = Resolver::new(Bindings::new(), &req, root.path(), false);
    assert_eq!(
        eval.render("{{$seq 3 key='abc'}}{{$seq 3 key='abc'}}")
            .unwrap()
            .text,
        "001001"
    );
    let mut next = Resolver::new(Bindings::new(), &req, root.path(), false);
    assert_eq!(next.render("{{$seq 3 key='abc'}}").unwrap().text, "002");
    assert_eq!(next.render("{{$seq 3}}").unwrap().text, "001");
}

#[test]
fn masks_follow_templates_through_forms_headers_and_query_encoding() {
    let req = input(
        json!({"url":"{{base}}/:id?find={{key}}","pathParams":{"id":"{{key}}"},
        "body":{"type":"form","rows":[{"name":"field","value":"{{key}}"}]},
        "auth":{"type":"bearer","token":"{{key}}"},
        "headers":[{"name":"X-Sign","value":"{{$sha256 '{{$body}}'}}"}]}),
    );
    let mut b = Bindings::new();
    b.insert(
        "base".into(),
        binding("http://example.org", "collection", false),
    );
    b.insert("key".into(), binding("x &/y", "environment", true));
    let (req, auth) = prepare(
        b,
        req,
        zeroize::Zeroizing::new(String::new()),
        Path::new("."),
    )
    .unwrap();
    assert_eq!(&*auth, "x &/y");
    assert_eq!(req.url, "http://example.org/x%20%26%2Fy?find=x%20%26%2Fy");
    assert!(req.masks.body && req.masks.url && req.masks.header_values.contains("x-sign"));
}

#[test]
fn body_previews_mask_credentials_in_unsaved_json_and_form_inputs() {
    let tmp = tempfile::tempdir().unwrap();
    for body in [
        json!({"type":"json","text":r#"{"access_token":"unsaved"}"#}),
        json!({"type":"form","rows":[{"name":"password","value":"unsaved"}]}),
    ] {
        let req = input(json!({"body":body}));
        let p = preview(
            Bindings::new(),
            &req,
            tmp.path(),
            "{{$body}} {{$base64 '{{$body}}'}}",
        )
        .unwrap();
        assert!(
            p.tokens
                .iter()
                .all(|t| t.error.is_none() && t.value == "••••")
        );
    }
}

#[test]
fn an_extracted_value_that_is_not_a_secret_is_shown_and_still_never_expanded() {
    let req = input(json!({"url":"https://example.test/orders/{{id}}"}));
    let mut bindings = Bindings::new();
    bindings.insert("id".into(), binding("{{key}}", "runtime", false));
    bindings.insert("key".into(), binding("fixture", "environment", true));
    let (wire, _) = prepare(
        bindings,
        req,
        zeroize::Zeroizing::new(String::new()),
        Path::new("."),
    )
    .unwrap();
    // Braces a server sent stay text, so they cannot pull a secret into the next request.
    assert!(wire.url.ends_with("/orders/{{key}}"), "{}", wire.url);
    assert!(!wire.masks.url);
    assert!(!wire.masks.any());
}
