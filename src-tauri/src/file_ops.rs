use crate::ui_text::MessageKey as Msg;
use crate::{AppState, sftp, ssh::Connections, storage::Result};
use russh_sftp::{
    client::SftpSession,
    protocol::{FileAttributes, OpenFlags},
};
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
#[derive(Serialize)]
pub struct Outcome {
    pub completed: Vec<String>,
    pub errors: Vec<String>,
}
struct Node {
    path: String,
    relative: String,
    attrs: FileAttributes,
}
async fn normalized(s: &SftpSession, path: &str) -> Result<String> {
    sftp::path(path)?;
    let (parent, name) = path
        .trim_end_matches('/')
        .rsplit_once('/')
        .ok_or(Msg::NATIVE_FILE_OPS_USE_AN_ABSOLUTE_PATH.text())?;
    if name.is_empty() || matches!(name, "." | "..") {
        return Err(Msg::NATIVE_FILE_OPS_ROOT_OR_RELATIVE_PATH_ITEMS.into());
    }
    let base = s
        .canonicalize(if parent.is_empty() { "/" } else { parent })
        .await
        .map_err(sftp::failure)?;
    sftp::path(&base)?;
    Ok(format!("{}/{}", base.trim_end_matches('/'), name))
}
async fn tree(
    connections: &Connections,
    id: &str,
    s: &SftpSession,
    root: &str,
) -> Result<Vec<Node>> {
    let mut queue = vec![(root.to_string(), String::new())];
    let mut nodes = Vec::new();
    while let Some((path, relative)) = queue.pop() {
        if nodes.len() + queue.len() > 20000 || relative.matches('/').count() > 64 {
            return Err(Msg::NATIVE_FILE_OPS_FILE_OPERATIONS_ARE_LIMITED_TO.into());
        }
        let attrs = s.symlink_metadata(&path).await.map_err(sftp::failure)?;
        if attrs.file_type().is_dir() {
            let listing = sftp::list(connections, id, &path).await?;
            if listing.path.trim_end_matches('/') != path.trim_end_matches('/') {
                return Err(Msg::NATIVE_FILE_OPS_THE_FOLDER_HAS_BEEN_MOVED.into());
            }
            for entry in listing.entries {
                let name = entry.name;
                sftp::path(&name)?;
                queue.push((
                    format!("{path}/{name}"),
                    if relative.is_empty() {
                        name
                    } else {
                        format!("{relative}/{name}")
                    },
                ));
            }
        }
        nodes.push(Node {
            path,
            relative,
            attrs,
        });
    }
    Ok(nodes)
}
async fn remove(s: &SftpSession, nodes: &[Node]) -> Result<()> {
    for node in nodes.iter().rev() {
        let now = s
            .symlink_metadata(&node.path)
            .await
            .map_err(sftp::failure)?;
        if now.file_type().is_dir() != node.attrs.file_type().is_dir() {
            return Err(Msg::NATIVE_FILE_OPS_FILE_TYPE_HAS_CHANGED_DELETION.into());
        }
        if node.attrs.file_type().is_dir() {
            s.remove_dir(&node.path).await
        } else {
            s.remove_file(&node.path).await
        }
        .map_err(sftp::failure)?;
    }
    Ok(())
}
async fn copy(
    source: &SftpSession,
    dest: &SftpSession,
    nodes: &[Node],
    target: &str,
) -> Result<()> {
    if nodes
        .iter()
        .any(|n| !n.attrs.file_type().is_dir() && !n.attrs.file_type().is_file())
    {
        return Err(Msg::NATIVE_FILE_OPS_SYMBOLIC_LINKS_AND_DEVICE_FILES.into());
    }
    if dest.symlink_metadata(target).await.is_ok() {
        return Err(Msg::NATIVE_FILE_OPS_THE_TARGET_ITEM_ALREADY_EXISTS.into());
    }
    let staging = format!("{target}.dachsterm-{}.part", uuid::Uuid::new_v4());
    let mut created: Vec<(String, bool)> = Vec::new();
    let result: Result<()> = async {
        for node in nodes {
            let path = if node.relative.is_empty() {
                staging.clone()
            } else {
                format!("{staging}/{}", node.relative)
            };
            let current = source
                .symlink_metadata(&node.path)
                .await
                .map_err(sftp::failure)?;
            if current.file_type() != node.attrs.file_type()
                || current.size != node.attrs.size
                || current.mtime != node.attrs.mtime
            {
                return Err(Msg::NATIVE_FILE_OPS_THE_SOURCE_WAS_MODIFIED_DURING.into());
            }
            if node.attrs.file_type().is_dir() {
                dest.create_dir(&path).await.map_err(sftp::failure)?;
                created.push((path, true));
            } else {
                let mut input = source.open(&node.path).await.map_err(sftp::failure)?;
                let mut output = dest
                    .open_with_flags_and_attributes(
                        &path,
                        OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
                        FileAttributes {
                            permissions: Some(0o600),
                            ..Default::default()
                        },
                    )
                    .await
                    .map_err(sftp::failure)?;
                created.push((path, false));
                let mut buffer = vec![0; 65536];
                let mut copied = 0;
                loop {
                    let n = input.read(&mut buffer).await.map_err(sftp::failure)?;
                    if n == 0 {
                        break;
                    }
                    output
                        .write_all(&buffer[..n])
                        .await
                        .map_err(sftp::failure)?;
                    copied += n as u64;
                }
                output.shutdown().await.map_err(sftp::failure)?;
                let after = source
                    .symlink_metadata(&node.path)
                    .await
                    .map_err(sftp::failure)?;
                if Some(copied) != node.attrs.size
                    || after.size != node.attrs.size
                    || after.mtime != node.attrs.mtime
                {
                    return Err(Msg::NATIVE_FILE_OPS_THE_SOURCE_CONTENT_WAS_MODIFIED.into());
                }
            }
        }
        for (node, (path, _)) in nodes.iter().zip(&created).rev() {
            dest.set_metadata(
                path,
                FileAttributes {
                    permissions: node.attrs.permissions.map(|p| p & 0o777),
                    atime: node.attrs.atime,
                    mtime: node.attrs.mtime,
                    ..Default::default()
                },
            )
            .await
            .map_err(sftp::failure)?;
        }
        dest.rename(&staging, target).await.map_err(sftp::failure)?;
        Ok(())
    }
    .await;
    if result.is_err() {
        for (path, is_dir) in created.into_iter().rev() {
            if is_dir {
                let _ = dest.remove_dir(path).await;
            } else {
                let _ = dest.remove_file(path).await;
            }
        }
    }
    result
}
pub async fn batch(
    connections: &Connections,
    id: &str,
    source_id: &str,
    operation: &str,
    paths: &[String],
    directory: &str,
) -> Result<Outcome> {
    if connections.control(id)?.profile.protocol != "ssh" {
        if source_id != id {
            return Err(Msg::NATIVE_FILE_OPS_FTP_COPY_AND_MOVE_OPERATIONS.into());
        }
        return crate::ftp::batch(&*connections.ftp_session(id)?, operation, paths, directory)
            .await;
    }
    if paths.is_empty() || paths.len() > 1000 {
        return Err(Msg::NATIVE_FILE_OPS_SELECT_BETWEEN1_AND1.into());
    }
    if !["copy", "move", "delete"].contains(&operation) {
        return Err(Msg::NATIVE_FILE_OPS_UNSUPPORTED_FILE_OPERATION.into());
    }
    if operation == "move" && source_id != id {
        return Err(Msg::NATIVE_FILE_OPS_COPY_TO_A_DIFFERENT_CONNECTION.into());
    }
    let source = sftp::open(connections, source_id).await?;
    let dest = sftp::open(connections, id).await?;
    let base = dest.canonicalize(directory).await.map_err(sftp::failure)?;
    sftp::path(&base)?;
    let same_server = crate::editor::destination(&connections.control(id)?.profile)
        == crate::editor::destination(&connections.control(source_id)?.profile);
    let mut outcome = Outcome {
        completed: Vec::new(),
        errors: Vec::new(),
    };
    for path in paths {
        let result: Result<()> = async {
            let path = normalized(&source, path).await?;
            let name = path
                .rsplit('/')
                .next()
                .ok_or(Msg::NATIVE_FILE_OPS_ITEM_NAME_ERROR.text())?;
            let mut target = format!("{}/{name}", base.trim_end_matches('/'));
            if operation == "copy" && same_server && target == path {
                for n in 1..1000 {
                    let candidate =
                        Msg::NATIVE_FILE_OPS_COPY.format(&[("target", &target), ("n", &n)]);
                    if dest.symlink_metadata(&candidate).await.is_err() {
                        target = candidate;
                        break;
                    }
                }
            }
            if operation != "delete"
                && same_server
                && (target == path || target.starts_with(&format!("{path}/")))
            {
                return Err(Msg::NATIVE_FILE_OPS_YOU_CANNOT_PASTE_INTO_THE.into());
            }
            if operation == "move" {
                if dest.symlink_metadata(&target).await.is_ok() {
                    return Err(Msg::NATIVE_FILE_OPS_DESTINATION_NAME_ALREADY_EXISTS.into());
                }
                source.rename(&path, &target).await.map_err(sftp::failure)
            } else {
                let nodes = tree(connections, source_id, &source, &path).await?;
                if operation == "delete" {
                    remove(&source, &nodes).await
                } else {
                    copy(&source, &dest, &nodes, &target).await
                }
            }
        }
        .await;
        match result {
            Ok(()) => outcome.completed.push(path.clone()),
            Err(e) => outcome.errors.push(format!("{path}: {e}")),
        }
    }
    Ok(outcome)
}
#[tauri::command]
pub async fn file_batch(
    state: tauri::State<'_, AppState>,
    id: String,
    source_id: String,
    operation: String,
    paths: Vec<String>,
    directory: String,
) -> Result<Outcome> {
    let control = state.connections.control(&id)?;
    let mut stop = control.stop.subscribe();
    tokio::select! {biased;_=stop.changed()=>Err(Msg::NATIVE_FILE_OPS_CONNECTION_TERMINATED_FILE_OPERATIONS_HAVE.into()),result=batch(&state.connections,&id,&source_id,&operation,&paths,&directory)=>result}
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Clipboard {
    pub source_id: String,
    pub operation: String,
    pub paths: Vec<String>,
}
#[tauri::command]
pub fn file_clipboard(
    state: tauri::State<AppState>,
    action: String,
    value: Option<Clipboard>,
) -> Result<Option<Clipboard>> {
    let mut clipboard = state.file_clipboard.lock().unwrap();
    match action.as_str() {
        "get" => {}
        "clear" => *clipboard = None,
        "set" => {
            let value = value.ok_or(Msg::NATIVE_FILE_OPS_NO_CLIPBOARD_ITEMS_AVAILABLE.text())?;
            if !["copy", "move"].contains(&value.operation.as_str())
                || value.paths.is_empty()
                || value.paths.len() > 1000
            {
                return Err(Msg::NATIVE_FILE_OPS_PLEASE_VERIFY_THE_ITEMS_TO.into());
            }
            state.connections.control(&value.source_id)?;
            for path in &value.paths {
                sftp::path(path)?;
            }
            *clipboard = Some(value);
        }
        _ => return Err(Msg::NATIVE_FILE_OPS_CLIPBOARD_OPERATION_ERROR.into()),
    }
    Ok(clipboard.clone())
}
