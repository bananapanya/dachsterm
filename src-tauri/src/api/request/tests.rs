use super::*;
use tempfile::TempDir;

fn fixture() -> (TempDir, PathBuf, String) {
    let temp = tempfile::tempdir().unwrap();
    let root = files::canonical_root(temp.path()).unwrap();
    super::super::collection::create(&root, "컬렉션").unwrap();
    let path = "요청.req.json".to_owned();
    files::write_json(&root.join(&path),&json!({"format":1,"seq":4,"name":"요청","method":"GET","url":"/test","future":{"enabled":true}}),false).unwrap();
    (temp, root, path)
}

#[test]
fn metadata_and_sidecar_external_edits_return_latest_without_clobbering() {
    let (_temp, root, path) = fixture();
    let old = read(&root, &path).unwrap();
    let mut draft = old.document;
    draft["body"] = json!({"type":"json","text":"{\n  \"a\": 1\n}"});
    let Save::Saved { snapshot } = save(&root, &path, draft, &old.revision).unwrap() else {
        panic!("save failed")
    };
    let disk = files::read_json(&root.join(&path)).unwrap();
    assert_eq!(disk["future"], json!({"enabled":true}));
    assert!(disk["body"].get("text").is_none());
    let side = files::body_path(&root.join(&path), &disk).unwrap().unwrap();
    fs::write(&side, "outside").unwrap();
    let mut draft = snapshot.document;
    draft["method"] = "POST".into();
    let Save::Conflict { snapshot: conflict } =
        save(&root, &path, draft.clone(), &snapshot.revision).unwrap()
    else {
        panic!("missing conflict")
    };
    assert_eq!(conflict.document["body"]["text"], "outside");
    assert_eq!(
        files::read_json(&root.join(&path)).unwrap()["method"],
        "GET"
    );
    let Save::Saved {
        snapshot: final_copy,
    } = save(&root, &path, draft, &conflict.revision).unwrap()
    else {
        panic!("retry failed")
    };
    assert_eq!(final_copy.document["method"], "POST");
    assert_eq!(final_copy.document["body"]["text"], "{\n  \"a\": 1\n}");
    let mut external = files::read_json(&root.join(&path)).unwrap();
    external["seq"] = 5.into();
    files::write_json(&root.join(&path), &external, true).unwrap();
    assert!(matches!(
        save(&root, &path, final_copy.document, &final_copy.revision).unwrap(),
        Save::Conflict { .. }
    ));
}

#[test]
fn two_requests_sharing_a_sidecar_keep_independent_text_after_save() {
    let (_temp, root, path) = fixture();
    let target = root.join(&path);
    let mut value = files::read_json(&target).unwrap();
    value["body"] = json!({"type":"text","file":"both.body.txt","future":5});
    fs::write(root.join("both.body.txt"), "old").unwrap();
    files::write_json(&target, &value, true).unwrap();
    files::write_json(&root.join("second.req.json"), &value, false).unwrap();
    let old = read(&root, &path).unwrap();
    let mut edited = old.document;
    edited["body"] = json!({"type":"text","text":"new\ntext"});
    let Save::Saved { snapshot } = save(&root, &path, edited, &old.revision).unwrap() else {
        panic!("save failed")
    };
    assert_eq!(snapshot.document["body"]["text"], "new\ntext");
    assert_eq!(snapshot.document["body"]["future"], 5);
    assert_eq!(
        read(&root, "second.req.json").unwrap().document["body"]["text"],
        "old"
    );
}
#[test]
fn soap_and_oauth_edits_roundtrip_and_can_be_removed() {
    let (_temp, root, path) = fixture();
    let mut snap = read(&root, &path).unwrap();
    for version in ["1.1", "1.2"] {
        snap.document["soap"] = json!({"action":"urn:check","version":version,"headers":"<trace/>","username":"user","security":"digest","passwordVariable":"secretRef"});
        snap.document["auth"] = json!({"type":"oauth2","clientId":"local","tokenUrl":format!("https://example.invalid/{version}"),"resourcePassword":"{{secretRef}}"});
        let Save::Saved { snapshot } = save(&root, &path, snap.document, &snap.revision).unwrap()
        else {
            panic!("conflict")
        };
        snap = snapshot;
        assert_eq!(snap.document["soap"]["version"], version);
        assert_eq!(
            snap.document["auth"]["tokenUrl"],
            format!("https://example.invalid/{version}")
        );
    }
    snap.document["soap"] = Value::Null;
    snap.document["auth"] = json!({"type":"none"});
    let Save::Saved { snapshot } = save(&root, &path, snap.document, &snap.revision).unwrap()
    else {
        panic!("conflict")
    };
    assert!(snapshot.document["soap"].is_null());
    assert!(snapshot.document["auth"].get("tokenUrl").is_none());
}

#[test]
fn secret_fields_are_not_written_to_shared_files() {
    let (_temp, root, path) = fixture();
    let old = read(&root, &path).unwrap();
    for (field, value) in [
        ("auth", json!({"type":"basic","password":"private"})),
        (
            "auth",
            json!({"type":"oauth2","tokenUrl":"https://example.test/oauth?token=private"}),
        ),
        (
            "auth",
            json!({"type":"oauth2","tokenUrl":"https://user:private@example.test/oauth"}),
        ),
        (
            "auth",
            json!({"type":"oauth2","grant":"password","resourcePassword":"private"}),
        ),
        (
            "body",
            json!({"type":"form","rows":[{"name":"password","value":"private"}]}),
        ),
        ("pathParams", json!({"accountToken":"private"})),
        ("settings", json!({"proxy":{"password":"private"}})),
        (
            "examples",
            json!([{"status":200,"body":r#"{"password":"private"}"#}]),
        ),
        (
            "body",
            json!({"type":"json","text":r#"{"account":{"password":"private"}}"#}),
        ),
        ("headers", json!([{"name":"cOoKie","value":"private"}])),
        ("url", json!("https://example.org/?access_token=private")),
        ("url", json!("https://user:private@example.org/")),
    ] {
        let mut draft = old.document.clone();
        draft[field] = value;
        assert!(save(&root, &path, draft, &old.revision).is_err());
    }
    let mut templated = old.document;
    templated["body"] = json!({"type":"json","text":r#"{"token_count":"5","tokenizer":"word","cookieEnabled":"false"}"#});
    templated["examples"] = json!([{"status":200,"body":r#"{"password":"••••"}"#}]);
    templated["headers"] = json!([{"name":"Authorization","value":"Bearer {{token}}"}]);
    templated["settings"] = json!({"proxy":{"password":"{{proxyPassword}}"}});
    assert!(matches!(
        save(&root, &path, templated, &old.revision).unwrap(),
        Save::Saved { .. }
    ));
}

#[test]
fn nested_headers_override_case_insensitively_and_auth_inherits() {
    let (_temp, root, path) = fixture();
    let mut meta = files::read_json(&root.join("collection.json")).unwrap();
    meta["headers"] = json!([{"name":"Accept","value":"old"},{"name":"X-Level","value":"one"}]);
    meta["auth"] = json!({"type":"basic","username":"test"});
    files::write_json(&root.join("collection.json"), &meta, true).unwrap();
    fs::create_dir(root.join("sub")).unwrap();
    files::write_json(
        &root.join("sub/folder.json"),
        &json!({"format":1,"headers":[{"name":"accept","value":"new"}],"auth":{"type":"inherit"}}),
        false,
    )
    .unwrap();
    fs::rename(root.join(&path), root.join("sub").join(&path)).unwrap();
    let read = read(&root, &format!("sub/{path}")).unwrap();
    assert_eq!(
        read.inherited_headers,
        vec![
            json!({"name":"X-Level","value":"one"}),
            json!({"name":"accept","value":"new"})
        ]
    );
    assert_eq!(read.inherited_auth["type"], "basic");
}

#[test]
fn saves_nested_signature_templates_and_blocks_literal_private_variables() {
    let (_tmp, root, path) = fixture();
    let snap = read(&root, &path).unwrap();
    let mut draft = snap.document;
    draft["variables"] = json!([{"name":"password","value":"clear-value"}]);
    assert!(save(&root, &path, draft.clone(), &snap.revision).is_err());
    draft["variables"][0]["value"] = json!("{{vaultPassword}}");
    draft["headers"] = json!([{"name":"signature","value":"{{$hmacSha256 {{key}} '{{$body}}'}}"}]);
    draft["preRequest"] = json!([{"name":"id","value":"{{$uuid}}"}]);
    draft["extract"] =
        json!([{"source":"header","name":"next","scope":"runtime","expression":"x-next"}]);
    let Save::Saved { snapshot } = save(&root, &path, draft, &snap.revision).unwrap() else {
        panic!("revision changed")
    };
    assert_eq!(snapshot.document["extract"][0]["name"], "next");
}
