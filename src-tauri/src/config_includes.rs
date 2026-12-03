//! Include discovery lists paths first. Only explicitly approved regular files are read.
use crate::storage::Result;
use crate::ui_text::MessageKey as Msg;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
#[derive(Serialize)]
pub struct Plan {
    pub token: String,
    pub files: Vec<String>,
}
struct Pending {
    root: PathBuf,
    source: PathBuf,
    files: Vec<String>,
    encoding: String,
    created: Instant,
}
fn pending() -> &'static Mutex<HashMap<String, Pending>> {
    static PLANS: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
    PLANS.get_or_init(Default::default)
}
fn regular(root: &Path, path: &Path) -> Result<PathBuf> {
    let p = path
        .canonicalize()
        .map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_UNABLE_TO_VERIFY_INCLUDE_FILE.text())?;
    if !p.starts_with(root)
        || std::fs::symlink_metadata(path)
            .map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_FILE_VERIFICATION_FAILED.text())?
            .file_type()
            .is_symlink()
        || !p.is_file()
    {
        return Err(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_PATH_IS_NOT_A.into());
    }
    Ok(p)
}
pub fn plan(source: &Path, encoding: &str) -> Result<Plan> {
    let root = source
        .parent()
        .ok_or(Msg::NATIVE_CONFIG_INCLUDES_CONFIGURATION_ROOT_ERROR.text())?
        .canonicalize()
        .map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_CONFIGURATION_ROOT_ERROR.text())?;
    let source = regular(&root, source)?;
    let mut files = Vec::new();
    let mut visited = 0;
    fn list(
        root: &Path,
        dir: &Path,
        depth: usize,
        files: &mut Vec<String>,
        visited: &mut usize,
    ) -> Result<()> {
        if depth > 8 {
            return Err(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_EXPLORATION_DEPTH_EXCEEDS8.into());
        }
        for e in std::fs::read_dir(dir)
            .map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_FAILED_TO_READ_INCLUDE_LIST.text())?
        {
            *visited += 1;
            if *visited > 1000 {
                return Err(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_LIST_EXCEEDS1000_ITEMS.into());
            }
            let e =
                e.map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_FAILED_TO_READ_INCLUDE_LIST.text())?;
            let kind = e
                .file_type()
                .map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_FILE_TYPE_ERROR.text())?;
            if kind.is_symlink() {
                continue;
            }
            let p = e
                .path()
                .canonicalize()
                .map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_FILE_PATH_ERROR.text())?;
            if !p.starts_with(root) {
                return Err(
                    Msg::NATIVE_CONFIG_INCLUDES_LINKS_OUTSIDE_THE_CONFIGURATION_ROOT.into(),
                );
            }
            if kind.is_dir() {
                list(root, &p, depth + 1, files, visited)?;
            } else if kind.is_file() {
                files.push(
                    p.strip_prefix(root)
                        .map_err(|_| Msg::NATIVE_CONFIG_INCLUDES_CONFIGURATION_ROOT_ERROR.text())?
                        .to_string_lossy()
                        .replace('\\', "/"),
                );
            }
        }
        Ok(())
    }
    list(&root, &root, 0, &mut files, &mut visited)?;
    files.sort();
    let token = uuid::Uuid::new_v4().to_string();
    let mut plans = pending().lock().unwrap();
    plans.retain(|_, p| p.created.elapsed() < Duration::from_secs(600));
    if plans.len() >= 4 {
        plans.clear();
    }
    plans.insert(
        token.clone(),
        Pending {
            root,
            source,
            files: files.clone(),
            encoding: encoding.into(),
            created: Instant::now(),
        },
    );
    Ok(Plan { token, files })
}
fn expand(plan: &Pending, approved: &HashSet<String>) -> Result<String> {
    fn read(
        plan: &Pending,
        path: &Path,
        approved: &HashSet<String>,
        stack: &mut HashSet<PathBuf>,
        bytes: &mut usize,
        reads: &mut usize,
    ) -> Result<String> {
        let path = regular(&plan.root, path)?;
        *reads += 1;
        if *reads > 64 || stack.len() >= 8 || !stack.insert(path.clone()) {
            return Err(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_CIRCULAR_REFERENCE_DEPTH_OR.into());
        }
        let data = zeroize::Zeroizing::new(crate::maintenance::read_config(&path)?);
        *bytes += data.len();
        if *bytes > crate::maintenance::MAX_CONFIG_BYTES {
            return Err(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_TOTAL_SIZE_LIMIT_OF.into());
        }
        let text = zeroize::Zeroizing::new(crate::session_transfer::decode(&data, &plan.encoding)?);
        let mut out = String::new();
        for line in text.lines() {
            let w = crate::session_transfer::words(line)?;
            if w.first().is_some_and(|w| w.eq_ignore_ascii_case("include")) {
                if w.len() < 2 {
                    return Err(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_FILE_MISSING.into());
                }
                for pattern in &w[1..] {
                    if pattern.starts_with('/')
                        || pattern.contains(['\\', ':', '~', '$', '%'])
                        || pattern.split('/').any(|v| v == ".." || v == ".")
                    {
                        return Err(
                            Msg::NATIVE_CONFIG_INCLUDES_INCLUDES_ONLY_SUPPORT_RELATIVE_PATHS.into(),
                        );
                    }
                    let matched: Vec<_> = plan
                        .files
                        .iter()
                        .filter(|name| crate::session_transfer::glob(pattern, name))
                        .collect();
                    if matched.is_empty() {
                        return Err(Msg::NATIVE_CONFIG_INCLUDES_NO_MATCHING_FILES_FOUND_FOR.into());
                    }
                    for name in matched {
                        if !approved.contains(name) {
                            return Err(
                                Msg::NATIVE_CONFIG_INCLUDES_READ_PERMISSION_REQUIRED_IN_INCLUDE
                                    .format(&[("name", &name)]),
                            );
                        }
                        out.push_str(&read(
                            plan,
                            &plan.root.join(name),
                            approved,
                            stack,
                            bytes,
                            reads,
                        )?);
                    }
                }
            } else {
                out.push_str(line);
                out.push('\n');
            }
        }
        stack.remove(&path);
        Ok(out)
    }
    read(
        plan,
        &plan.source,
        approved,
        &mut HashSet::new(),
        &mut 0,
        &mut 0,
    )
}
#[tauri::command]
pub async fn config_include_preview(
    app: tauri::AppHandle,
    token: String,
    files: Vec<String>,
) -> Result<crate::session_transfer::approval::Reviewed> {
    crate::blocking::blocking(app, move |_| preview(token, files)).await
}
/// Reads the approved files with the plan taken out of the shared list, so no lock is held while
/// the disk is read. A failed read puts the plan back for another try.
fn preview(
    token: String,
    files: Vec<String>,
) -> Result<crate::session_transfer::approval::Reviewed> {
    let expired = || String::from(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_PREVIEW_HAS_EXPIRED);
    let plan = pending()
        .lock()
        .unwrap()
        .remove(&token)
        .ok_or_else(expired)?;
    if plan.created.elapsed() > Duration::from_secs(600) {
        return Err(expired());
    }
    let result = if files.iter().any(|f| !plan.files.contains(f)) {
        Err(Msg::NATIVE_CONFIG_INCLUDES_INCLUDE_FILE_NOT_IN_LIST.into())
    } else {
        expand(&plan, &files.into_iter().collect()).and_then(|text| {
            let text = zeroize::Zeroizing::new(text);
            crate::session_transfer::parse(text.as_bytes(), "openssh", "utf-8")
        })
    };
    if result.is_err() {
        pending().lock().unwrap().insert(token, plan);
    }
    result.map(crate::session_transfer::approval::review)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn include_requires_approval_and_blocks_cycle_escape() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().canonicalize().unwrap();
        std::fs::write(root.join("config"), "Include child\n").unwrap();
        std::fs::write(root.join("child"), "Host lab\n User tester\n").unwrap();
        let p = Pending {
            source: root.join("config"),
            root: root.clone(),
            files: vec!["config".into(), "child".into()],
            encoding: "utf-8".into(),
            created: Instant::now(),
        };
        assert!(expand(&p, &HashSet::new()).is_err());
        let allowed = HashSet::from(["child".into(), "config".into()]);
        assert!(expand(&p, &allowed).unwrap().contains("Host lab"));
        std::fs::write(root.join("child"), "Include config").unwrap();
        assert!(expand(&p, &allowed).is_err());
        std::fs::write(root.join("config"), "Include ../outside").unwrap();
        assert!(expand(&p, &allowed).is_err());
    }
    #[test]
    fn a_failed_preview_can_be_tried_again_and_a_good_one_only_once() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(
            d.path().join("config"),
            "Include child
",
        )
        .unwrap();
        std::fs::write(
            d.path().join("child"),
            "Host lab
 User tester
",
        )
        .unwrap();
        let token = plan(&d.path().join("config"), "utf-8").unwrap().token;
        assert!(preview(token.clone(), vec!["config".into()]).is_err());
        let both = || vec!["config".into(), "child".into()];
        assert!(preview(token.clone(), both()).is_ok());
        assert!(preview(token, both()).is_err());
    }
}
