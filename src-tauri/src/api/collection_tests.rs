use super::*;
use std::path::PathBuf;
use tempfile::TempDir;

fn root() -> (TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let root = canonical_root(temp.path()).unwrap();
    create(&root, "주문 API").unwrap();
    (temp, root)
}

fn request(name: &str, seq: i64) -> serde_json::Value {
    json!({ "format": 1, "seq": seq, "method": "POST", "name": name, "url": "/orders" })
}

#[test]
fn creating_never_overwrites_and_moving_preserves_identity() {
    let (temp, root) = root();
    let manifest = fs::read(root.join("collection.json")).unwrap();
    let (id, name) = identity(&root).unwrap();
    assert!(Uuid::parse_str(&id).is_ok());
    assert_eq!(name, "주문 API");
    assert!(create(&root, "다른 이름").is_err());
    assert_eq!(fs::read(root.join("collection.json")).unwrap(), manifest);
    let destination = tempfile::tempdir().unwrap();
    let moved = destination.path().join("옮긴 폴더");
    fs::rename(temp.path(), &moved).unwrap();
    assert_eq!(
        identity(&canonical_root(&moved).unwrap()).unwrap(),
        (id, name)
    );
}

#[test]
fn tree_reads_nested_metadata_sidecars_and_external_order_each_time() {
    let (_temp, root) = root();
    let folder = root.join("주문");
    fs::create_dir(&folder).unwrap();
    for name in ["environments", "mocks", "loads", "layouts", "data", ".git"] {
        fs::create_dir(root.join(name)).unwrap();
        fs::write(root.join(name).join("ignored.req.json"), "broken").unwrap();
    }
    let body = "{\n  \"order\": 8\n}\n";
    fs::write(folder.join("new.body.json"), body).unwrap();
    let mut new = request("주문 생성", 7);
    new["body"] = json!({ "type": "json", "file": "new.body.json" });
    files::write_json(&folder.join("new.req.json"), &new, false).unwrap();
    files::write_json(&folder.join("other.req.json"), &request("조회", 1), false).unwrap();
    let initial = tree(&root).unwrap();
    assert_eq!(initial.items.len(), 1);
    assert_eq!(initial.items[0].name, "주문");
    let children = &initial.items[0].children;
    assert_eq!(children.len(), 2);
    assert_eq!(children[1].name, "주문 생성");
    assert_eq!(children[1].path, "주문/new.req.json");
    assert_eq!(children[1].method.as_deref(), Some("POST"));
    new["seq"] = 0.into();
    new["name"] = "바뀐 이름".into();
    fs::write(folder.join("new.req.json"), format!("\u{feff}{new}")).unwrap();
    fs::write(folder.join("folder.json"), r#"{"format":1,"seq":12}"#).unwrap();
    let refreshed = tree(&root).unwrap();
    assert_eq!(refreshed.items[0].seq, 12);
    assert_eq!(refreshed.items[0].children[0].name, "바뀐 이름");
    assert_eq!(
        fs::read_to_string(folder.join("new.body.json")).unwrap(),
        body
    );
}

#[test]
fn broken_and_newer_metadata_stays_available_as_source() {
    let (_temp, root) = root();
    fs::create_dir(root.join("folder")).unwrap();
    fs::write(root.join("folder/folder.json"), "incomplete").unwrap();
    fs::write(root.join("future.req.json"), r#"{"format":9}"#).unwrap();
    fs::write(root.join("notes.txt"), "unrelated").unwrap();
    let items = tree(&root).unwrap().items;
    assert_eq!(items.len(), 2);
    assert!(items.iter().all(|i| i.error.is_some()));
    assert_eq!(raw(&root, "folder").unwrap(), "incomplete");
    assert_eq!(raw(&root, "future.req.json").unwrap(), r#"{"format":9}"#);
    assert!(raw(&root, "notes.txt").is_err());
    fs::write(root.join("collection.json"), "broken").unwrap();
    assert!(tree(&root).is_err());
    assert_eq!(raw(&root, "collection.json").unwrap(), "broken");
}

#[test]
fn nested_collections_are_independent_roots_and_cannot_be_walked_as_folders() {
    let (_temp, root) = root();
    let nested = root.join("nested");
    fs::create_dir(&nested).unwrap();
    create(&nested, "Independent").unwrap();
    files::write_json(&nested.join("inner.req.json"), &request("inner", 1), false).unwrap();
    assert!(tree(&root).unwrap().items.is_empty());
    assert!(raw(&root, "nested/inner.req.json").is_err());
    assert_eq!(tree(&nested).unwrap().items[0].name, "inner");
}

#[test]
fn oversized_metadata_has_a_bounded_raw_preview() {
    let (_temp, root) = root();
    let oversized = vec![b'x'; 3 * 1024 * 1024];
    fs::write(root.join("large.req.json"), &oversized).unwrap();
    let tree = tree(&root).unwrap();
    assert_eq!(
        tree.items[0].error.as_deref(),
        Some(Msg::NATIVE_API_COLLECTION_LARGE_METADATA.text())
    );
    let preview = raw(&root, "large.req.json").unwrap();
    assert!(preview.starts_with('x'));
    assert!(preview.len() < oversized.len());
    assert!(preview.ends_with(Msg::NATIVE_API_COLLECTION_PREVIEW_LIMIT.text()));
}

#[test]
fn paths_and_body_references_stay_in_the_collection() {
    let (_temp, root) = root();
    let outside = tempfile::tempdir().unwrap();
    let outside_file = outside.path().join("data.req.json");
    fs::write(&outside_file, "outside").unwrap();
    let link = root.join("elsewhere");
    #[cfg(windows)]
    std::os::windows::fs::symlink_dir(outside.path(), &link).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(outside.path(), &link).unwrap();
    assert!(resolve(&root, "elsewhere/data.req.json").is_err());
    assert!(raw(&root, "../data.req.json").is_err());
    assert!(tree(&root).unwrap().items.is_empty());
    let body_link = root.join("linked.body.txt");
    #[cfg(windows)]
    std::os::windows::fs::symlink_file(&outside_file, &body_link).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside_file, &body_link).unwrap();
    let mut req = request("Send", 1);
    for name in [
        "linked.body.txt",
        "../other",
        r"elsewhere\data.req.json",
        "collection.json",
        "sub/item",
    ] {
        req["body"] = json!({"file": name});
        files::write_json(&root.join("bad.req.json"), &req, true).unwrap();
        assert!(tree(&root).unwrap().items[0].error.is_some(), "{name}");
    }
    assert_eq!(fs::read_to_string(outside_file).unwrap(), "outside");
}
