use super::*;

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

#[test]
fn reads_each_worktree_record() {
    let listing = format!(
        "worktree C:/src/app\nHEAD {A}\nbranch refs/heads/main\n\n\
         worktree C:/src/app-feat x\r\nHEAD {B}\r\nbranch refs/heads/feat/x\r\nlocked reason here\r\n\r\n\
         worktree /srv/detached\nHEAD {A}\ndetached\nprunable gitdir file points to non-existent location\n\n\
         worktree relative/path\nHEAD {A}\n\n\
         worktree /srv/new\nHEAD {NO_COMMIT}\nbranch refs/heads/empty\n\n"
    );
    let entries = parse_entries(listing.as_bytes());
    let entry = |path: &str, main, head: Option<&str>, branch: Option<&str>| Entry {
        path: path.into(),
        main,
        head: head.map(str::to_string),
        branch: branch.map(str::to_string),
        bare: false,
        locked: false,
        prunable: false,
    };
    assert_eq!(
        entries,
        vec![
            entry("C:/src/app", true, Some(A), Some("main")),
            Entry {
                locked: true,
                ..entry("C:/src/app-feat x", false, Some(B), Some("feat/x"))
            },
            Entry {
                prunable: true,
                ..entry("/srv/detached", false, Some(A), None)
            },
            entry("/srv/new", false, None, Some("empty")),
        ]
    );
    let bare = parse_entries(b"worktree /srv/bare.git\nbare\n\nworktree /srv/w\nHEAD x\n");
    assert!(bare[0].bare && bare[0].main);
    assert_eq!(bare[1].head, None);
    assert!(!bare[1].main);
}

#[test]
fn a_path_that_is_not_utf8_is_left_out_but_the_first_stays_main() {
    let entries = parse_entries(b"worktree /srv/a\xffb\nHEAD x\n\nworktree /srv/c\n");
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].path, "/srv/c");
    assert!(!entries[0].main);
}

#[test]
fn counts_changes_with_a_rename_as_one() {
    assert_eq!(count_changes(b""), 0);
    assert_eq!(
        count_changes(b" M a.txt\0R  new.txt\0old.txt\0?? dir/\0C  b\0a\0D  gone\0"),
        5
    );
    let many = b"?? f\0".repeat(MAX_ENTRIES + 10);
    assert_eq!(count_changes(&many) as usize, MAX_ENTRIES);
}

#[test]
fn reads_ahead_and_behind_counts() {
    assert_eq!(parse_counts(b"3\t5\n"), Some((3, 5)));
    assert_eq!(parse_counts(b"x\t5\n"), None);
    assert_eq!(parse_counts(b""), None);
}

#[test]
fn serializes_for_the_window() {
    let check = WorktreeCheck {
        changes: Some(0),
        links: vec!["node_modules".into()],
        link_count: 1,
        link_error: None,
    };
    assert_eq!(
        serde_json::to_string(&check).unwrap(),
        r#"{"changes":0,"links":["node_modules"],"linkCount":1,"linkError":null}"#
    );
}

/// A folder under the system's temporary folder, removed first if a failed run left it.
#[cfg(windows)]
fn scratch(label: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!(
        "dachsterm-links-{label}-{} 한글",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).unwrap();
    folder
}

/// A directory junction at `link` to `target`, as `npm` or a user makes one. No admin needed.
#[cfg(windows)]
pub(crate) fn junction(link: &Path, target: &Path) {
    let made = std::process::Command::new("cmd")
        .args(["/d", "/c", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .output()
        .unwrap();
    assert!(made.status.success(), "{made:?}");
}

#[cfg(windows)]
#[test]
fn finds_junctions_without_going_into_them_and_removes_only_the_links() {
    let folder = scratch("find");
    let tree = folder.join("tree");
    let outside = folder.join("outside");
    std::fs::create_dir_all(tree.join("src").join("deep")).unwrap();
    std::fs::create_dir_all(outside.join("inner")).unwrap();
    std::fs::write(outside.join("keep.txt"), "keep").unwrap();
    std::fs::write(outside.join("inner").join("deep.txt"), "deep").unwrap();
    std::fs::write(tree.join("src").join("a.txt"), "a").unwrap();
    junction(&tree.join("node_modules"), &outside);
    junction(&tree.join("src").join("deep").join("again"), &outside);
    // A link inside the target is not one of the tree's: the target is never entered.
    junction(&outside.join("inner").join("loop"), &tree);

    let links = directory_links(&tree).unwrap();
    let shown: Vec<String> = links.iter().map(|l| shown_link(&tree, l)).collect();
    assert_eq!(shown, ["node_modules", "src/deep/again"]);

    assert_eq!(break_links(&tree).unwrap(), shown);
    assert!(directory_links(&tree).unwrap().is_empty());
    assert!(!tree.join("node_modules").exists());
    assert_eq!(std::fs::read(outside.join("keep.txt")).unwrap(), b"keep");
    assert_eq!(
        std::fs::read(outside.join("inner").join("deep.txt")).unwrap(),
        b"deep"
    );
    assert_eq!(std::fs::read(tree.join("src").join("a.txt")).unwrap(), b"a");
    std::fs::remove_dir(outside.join("inner").join("loop")).unwrap();
    std::fs::remove_dir_all(&folder).unwrap();
}

#[cfg(windows)]
#[test]
fn a_folder_that_is_itself_a_link_is_refused() {
    let folder = scratch("self");
    let target = folder.join("target");
    std::fs::create_dir_all(&target).unwrap();
    junction(&folder.join("link"), &target);
    assert_eq!(
        directory_links(&folder.join("link")).unwrap_err(),
        Msg::NATIVE_GIT_WORKTREES_FOLDER_IS_LINK.text()
    );
    std::fs::remove_dir(folder.join("link")).unwrap();
    std::fs::remove_dir_all(&folder).unwrap();
}

/// Holds a junction open without letting it be deleted, so removing it fails as it would while
/// another program has it open.
#[cfg(windows)]
pub(crate) fn hold(link: &Path) -> std::fs::File {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(link)
        .unwrap()
}

#[cfg(windows)]
#[test]
fn a_link_that_cannot_be_removed_stops_with_its_name() {
    let folder = scratch("held");
    let tree = folder.join("tree");
    let outside = folder.join("outside");
    std::fs::create_dir_all(&tree).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    junction(&tree.join("node_modules"), &outside);
    let held = hold(&tree.join("node_modules"));
    let error = break_links(&tree).unwrap_err();
    assert!(error.contains("node_modules"), "{error}");
    drop(held);
    assert_eq!(break_links(&tree).unwrap(), ["node_modules"]);
    std::fs::remove_dir_all(&folder).unwrap();
}
