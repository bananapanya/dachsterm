use super::*;

fn setup() -> (tempfile::TempDir, Scopes) {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("collection");
    fs::create_dir(&dir).unwrap();
    let root = files::canonical_root(&dir).unwrap();
    collection::create(&root, "API").unwrap();
    let scopes = Scopes::new(&root, tmp.path()).unwrap();
    (tmp, scopes)
}

#[test]
fn personal_values_stay_local_and_nested_folders_take_precedence() {
    let (_tmp, s) = setup();
    let key = "host";
    let global = json!({"format":1,"variables":[{"name":key,"value":"global"}]});
    files::write_json(&s.global, &global, true).unwrap();
    edit::update_environment(
        &s,
        "dev",
        vec![json!({"name":key,"value":"shared","personal":"local"})],
        Some(true),
        None,
    )
    .unwrap();
    let env = s.environment("dev").unwrap();
    assert!(!env.to_string().contains("local"));
    let snap = s.snapshot("").unwrap();
    assert_eq!(snap["environments"][0]["variables"][0]["personal"], "local");
    let dir = s.root.join("folder");
    fs::create_dir(&dir).unwrap();
    let path = "folder/r.req.json";
    fs::write(s.root.join(path), "{}").unwrap();
    assert_eq!(s.disk_bindings(path, "dev").unwrap()[key].value, "local");
    assert_eq!(s.disk_bindings(path, "").unwrap()[key].value, "global");
    let mut coll = files::read_json(&s.root.join("collection.json")).unwrap();
    coll["variables"] = json!([{"name":key,"value":"collection"}]);
    coll["origin"] = json!("ssh-profile");
    files::write_json(&s.root.join("collection.json"), &coll, true).unwrap();
    assert_eq!(
        s.disk_bindings(path, "dev").unwrap()[key].value,
        "collection"
    );
    files::write_json(
        &dir.join("folder.json"),
        &json!({"format":1,"variables":[{"name":key,"value":"folder"}]}),
        true,
    )
    .unwrap();
    assert_eq!(s.disk_bindings(path, "dev").unwrap()[key].value, "folder");
    assert_eq!(s.disk_bindings("", "dev").unwrap()[key].value, "collection");
    assert_eq!(s.snapshot("").unwrap()["collectionOrigin"], "ssh-profile");
    assert_ne!(s.snapshot("").unwrap()["revision"], snap["revision"]);
}

#[test]
fn named_sequences_peek_without_advancing_and_survive_reopen() {
    let (_, s) = &setup();
    assert_eq!(sequence(&s.private, "order", true).unwrap(), 1);
    assert_eq!(sequence(&s.private, "order", false).unwrap(), 1);
    assert_eq!(sequence(&s.private, "", false).unwrap(), 1);
    assert_eq!(sequence(&s.private, "order", false).unwrap(), 2);
    assert!(s.env_path("../elsewhere", true).is_err());
}
#[test]
fn measurement_origin_follows_request_environment_then_collection() {
    let (tmp, scopes) = setup();
    let check = |environment, request| {
        local_origin(&scopes.root, tmp.path(), environment, request).unwrap()
    };
    assert!(check("", ""));
    let mut manifest = files::read_json(&scopes.root.join("collection.json")).unwrap();
    manifest["origin"] = json!("ssh-profile");
    files::write_json(&scopes.root.join("collection.json"), &manifest, true).unwrap();
    assert!(!check("", ""));
    assert!(check("", "local"));
    edit::update_environment(&scopes, "dev", vec![], None, Some("local".into())).unwrap();
    assert!(check("dev", ""));
    assert!(!check("dev", "ssh-profile"));
}

#[test]
fn tls_verification_uses_request_then_collection_then_secure_default() {
    let (tmp, scopes) = setup();
    let resolve = |request| {
        let mut settings = crate::api::http::model::Settings {
            verify_tls: request,
            ..Default::default()
        };
        apply_tls(&scopes.root, tmp.path(), &mut settings).unwrap();
        settings.verify_tls
    };
    assert_eq!(resolve(None), Some(true));
    files::write_json(
        &scopes.private.join("variables.json"),
        &json!({"format":1,"verifyTls":false}),
        true,
    )
    .unwrap();
    assert_eq!(scopes.snapshot("").unwrap()["collectionVerifyTls"], false);
    assert_eq!(resolve(None), Some(false));
    assert_eq!(resolve(Some(true)), Some(true));
    files::write_json(
        &scopes.private.join("variables.json"),
        &json!({"format":1,"verifyTls":true}),
        true,
    )
    .unwrap();
    assert_eq!(resolve(Some(false)), Some(false));
}

#[test]
#[ignore = "uses the OS credential store"]
fn secret_is_absent_from_shared_files_and_editor_state() {
    let (_tmp, s) = setup();
    let value = uuid::Uuid::new_v4().to_string();
    edit::update_environment(
        &s,
        "dev",
        vec![json!({"name":"code","secret":true,"value":value})],
        None,
        None,
    )
    .unwrap();
    let result = (
        s.snapshot("").unwrap(),
        s.environment("dev").unwrap(),
        s.locals().unwrap(),
        credentials::get(&s.credential("dev", "code")).unwrap(),
    );
    edit::update_environment(&s, "dev", vec![], None, None).unwrap();
    for doc in [result.0, result.1, result.2] {
        assert!(!doc.to_string().contains(&value));
    }
    assert_eq!(*result.3, value);
    assert!(
        credentials::get_optional(&s.credential("dev", "code"))
            .unwrap()
            .is_none()
    );
}

#[test]
fn extracted_override_is_opaque_and_preserves_the_shared_default() {
    let (_tmp, s) = setup();
    edit::update_environment(
        &s,
        "dev",
        vec![json!({"name":"tracking","value":"shared"})],
        None,
        None,
    )
    .unwrap();
    edit::extracted(&s, "dev", "tracking", "{{received}}", false).unwrap();
    fs::write(s.root.join("r.req.json"), "{}").unwrap();
    let bindings = s.disk_bindings("r.req.json", "dev").unwrap();
    assert!(bindings["tracking"].secret);
    assert_eq!(bindings["tracking"].value, "{{received}}");
    assert_eq!(
        s.environment("dev").unwrap()["variables"][0]["value"],
        "shared"
    );
}

#[test]
fn a_runtime_value_is_secret_only_as_a_credential_or_over_a_secret_variable() {
    let mut bindings = Bindings::new();
    bindings.insert(
        "pin".into(),
        Binding {
            value: String::new(),
            source: "environment".into(),
            secret: true,
        },
    );
    let jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
    for (name, value, secret) in [
        ("orderId", "42", false),
        ("next", "/orders?page=2", false),
        ("version", "1.2.3", false),
        ("plan", "basic plan", false),
        ("note", "eyJ.not.a.token", false),
        ("accessToken", "42", true),
        ("sessionId", "42", true),
        ("session", jwt, true),
        ("auth", "Bearer 0123456789abcdef", true),
        ("auth", "basic dXNlcjpwYXNz", true),
        ("pin", "42", true),
    ] {
        overlay(&mut bindings, name, value);
        assert_eq!(bindings[name].secret, secret, "{name}={value}");
        assert_eq!(bindings[name].source, "runtime");
    }
}
