use super::*;
use crate::api::collection;
use tempfile::TempDir;

struct Fixture {
    _tmp: TempDir,
    root: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        collection::create(&root, "Test").unwrap();
        Self { _tmp: tmp, root }
    }

    fn action(&self, action: Value) -> Result<()> {
        apply(
            &self.root,
            &self.root,
            serde_json::from_value(action).unwrap(),
        )
    }

    fn create(&self, parent: &str, kind: &str, name: &str) {
        self.action(json!({"kind":"create", "parent": parent, "name": name, "itemKind": kind}))
            .unwrap();
    }

    fn move_to(
        &self,
        dest: &Fixture,
        path: &str,
        parent: &str,
        before: Option<&str>,
    ) -> Result<()> {
        apply(
            &self.root,
            &dest.root,
            TreeAction::Move {
                path: path.into(),
                parent: parent.into(),
                before: before.map(str::to_owned),
            },
        )
    }

    fn data(&self, path: &str) -> Value {
        read_json(&self.root.join(path)).unwrap()
    }

    fn with_body(&self, filename: &str) {
        let path = self.root.join(filename);
        let mut data = read_json(&path).unwrap();
        data["body"] = json!({"type":"text", "file":"shared.body.txt"});
        data["custom"] = json!({"future": [1, 2]});
        write_json(&path, &data, true).unwrap();
        fs::write(path.with_file_name("shared.body.txt"), b"a\r\nb\n").unwrap();
    }

    fn names(&self, parent: &str) -> Vec<String> {
        children(&self.root, parent)
            .unwrap()
            .into_iter()
            .map(|i| {
                assert!(i.error.is_none(), "{:?}", i.error);
                i.name
            })
            .collect()
    }
}

#[test]
fn create_rename_and_reopen_from_disk_without_losing_unknown_fields() {
    let f = Fixture::new();
    f.create("", "folder", "주문");
    f.create("주문", "request", "조회");
    f.with_body("주문/조회.req.json");
    f.action(json!({"kind":"rename","path":"주문/조회.req.json","name":"상세"}))
        .unwrap();
    f.action(json!({"kind":"rename","path":"주문","name":"판매"}))
        .unwrap();
    let value = f.data("판매/상세.req.json");
    assert_eq!(value["custom"]["future"], json!([1, 2]));
    assert_eq!(value["name"], "상세");
    assert_eq!(
        fs::read(
            f.root
                .join("판매")
                .join(value["body"]["file"].as_str().unwrap())
        )
        .unwrap(),
        b"a\r\nb\n"
    );
    assert_eq!(
        collection::tree(&f.root).unwrap().items[0].children[0].name,
        "상세"
    );
    assert!(!f.root.join("주문").exists());
}

#[test]
fn duplicate_move_copy_and_delete_preserve_independent_and_shared_bodies() {
    let f = Fixture::new();
    let dest = Fixture::new();
    f.create("", "folder", "sub");
    for name in ["a", "b"] {
        f.create("", "request", name);
        f.with_body(&format!("{name}.req.json"));
    }
    f.action(json!({"kind":"duplicate","path":"a.req.json","name":"copy"}))
        .unwrap();
    let duplicate_body = f.data("copy.req.json")["body"]["file"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_ne!(duplicate_body, "shared.body.txt");
    fs::write(f.root.join(&duplicate_body), "changed").unwrap();
    assert_eq!(
        fs::read(f.root.join("shared.body.txt")).unwrap(),
        b"a\r\nb\n"
    );
    f.move_to(&f, "a.req.json", "sub", None).unwrap();
    assert!(
        f.root.join("shared.body.txt").is_file(),
        "b still refers to it"
    );
    f.move_to(&dest, "sub/a.req.json", "", None).unwrap();
    assert_eq!(dest.names(""), ["a"]);
    assert_eq!(f.names("sub"), ["a"]);
    dest.action(json!({"kind":"delete","path":"a.req.json"}))
        .unwrap();
    assert!(!dest.root.join("a.body.txt").exists());
    f.action(json!({"kind":"delete","path":"b.req.json"}))
        .unwrap();
    assert!(!f.root.join("shared.body.txt").exists());
}

#[test]
fn reorders_dense_or_tied_seq_without_renaming_paths() {
    let f = Fixture::new();
    for (name, seq) in [("a", 1), ("b", 1), ("c", 2), ("d", 3)] {
        f.create("", "request", name);
        update(
            &f.root.join(format!("{name}.req.json")),
            ItemKind::Request,
            None,
            Some(seq),
        )
        .unwrap();
    }
    f.move_to(&f, "d.req.json", "", Some("b.req.json")).unwrap();
    assert_eq!(f.names(""), ["a", "d", "b", "c"]);
    f.move_to(&f, "a.req.json", "", None).unwrap();
    assert_eq!(f.names(""), ["d", "b", "c", "a"]);
    assert!(
        f.move_to(&f, "a.req.json", "", Some("missing.req.json"))
            .is_err()
    );
    assert_eq!(f.names(""), ["d", "b", "c", "a"]);
}

#[test]
fn folder_copy_preserves_tree_and_sidecars_but_does_not_take_unrelated_data() {
    let f = Fixture::new();
    let dest = Fixture::new();
    f.create("", "folder", "group");
    f.create("group", "folder", "sub");
    f.create("group/sub", "request", "test");
    f.with_body("group/sub/test.req.json");
    fs::write(f.root.join("group/notes.txt"), "private").unwrap();
    fs::create_dir(f.root.join("group/.git")).unwrap();
    f.move_to(&dest, "group", "", None).unwrap();
    assert_eq!(dest.names("group/sub"), ["test"]);
    assert_eq!(
        dest.data("group/sub/test.req.json"),
        f.data("group/sub/test.req.json")
    );
    assert!(!dest.root.join("group/notes.txt").exists());
    assert!(!dest.root.join("group/.git").exists());
    assert!(f.action(json!({"kind":"delete","path":"group"})).is_err());
    assert!(f.root.join("group/sub/shared.body.txt").exists());
    assert!(f.root.join("group/notes.txt").exists());
    dest.action(json!({"kind":"delete","path":"group"}))
        .unwrap();
    assert!(dest.names("").is_empty());
}

#[test]
fn refuses_collisions_cycles_reserved_names_and_paths_outside_tree() {
    let f = Fixture::new();
    f.create("", "folder", "parent");
    f.create("parent", "folder", "child");
    assert!(f.move_to(&f, "parent", "parent/child", None).is_err());
    f.create("", "request", "one");
    for name in ["../escape", ".git", "environments", "folder.json", "NUL"] {
        assert!(
            f.action(json!({"kind":"create","parent":"","name":name,"itemKind":"folder"}))
                .is_err()
        );
    }
    assert!(
        f.action(json!({"kind":"delete","path":"collection.json"}))
            .is_err()
    );
    assert!(f.action(json!({"kind":"delete","path":""})).is_err());
    assert!(
        f.action(json!({"kind":"duplicate","path":"one.req.json","name":"one"}))
            .is_err()
    );
    assert_eq!(f.names(""), ["parent", "one"]);
}

#[test]
fn changes_case_without_overwriting_a_distinct_file_on_case_sensitive_volumes() {
    let f = Fixture::new();
    f.create("", "request", "Draft");
    f.with_body("Draft.req.json");
    f.action(json!({"kind":"rename","path":"Draft.req.json","name":"draft"}))
        .unwrap();
    assert_eq!(f.names(""), ["draft"]);
    assert_eq!(children(&f.root, "").unwrap()[0].path, "draft.req.json");
    assert_eq!(f.data("draft.req.json")["custom"]["future"], json!([1, 2]));
    if !f.root.join("DRAFT.req.json").exists() {
        f.create("", "request", "DRAFT");
        assert!(
            f.action(json!({"kind":"rename","path":"draft.req.json","name":"DRAFT"}))
                .is_err()
        );
        assert_eq!(f.names(""), ["draft", "DRAFT"]);
    }
}
