use super::{Encoding, Session, Stream, failure, path};
use crate::{
    sftp::{Entry, Listing},
    storage::Result,
    ui_text::MessageKey as Msg,
};
use std::time::Duration;
use suppaftp::Status;
use tokio::io::AsyncReadExt;
async fn lines(ftp: &mut Stream, command: &str, encoding: &str) -> Result<Vec<String>> {
    let (_, mut stream) = ftp
        .custom_data_command(command, &[Status::AboutToSend, Status::AlreadyOpen])
        .await
        .map_err(failure)?;
    let mut bytes = Vec::new();
    (&mut stream)
        .take(4 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(failure)?;
    if bytes.len() > 4 * 1024 * 1024 {
        return Err(Msg::NATIVE_FTP_FTP_LIST_EXCEEDS4MIB.into());
    }
    stream.finish().await.map_err(failure)?;
    let text = Encoding(encoding.into());
    let text = suppaftp::Encoding::decode(&text, &bytes);
    if text.contains('\u{fffd}') {
        return Err(Msg::NATIVE_FTP_FILE_NAME_ENCODING_IS_INCORRECT.into());
    }
    let lines: Vec<_> = text.lines().map(str::to_owned).collect();
    if lines.len() > 20000 {
        return Err(Msg::NATIVE_FTP_FOLDER_ITEMS_ARE_DISPLAYED_UP.into());
    }
    Ok(lines)
}
pub async fn list(session: &Session, directory: &str) -> Result<Listing> {
    path(directory)?;
    tokio::time::timeout(Duration::from_secs(30), async {
        let mut ftp = session.open().await?;
        ftp.cwd(directory).await.map_err(failure)?;
        let base = ftp.pwd().await.map_err(failure)?;
        path(&base)?;
        let (lines, mlsd) = match lines(&mut ftp, "MLSD", &session.profile.encoding).await {
            Ok(lines) => (lines, true),
            Err(_) => (
                lines(&mut ftp, "LIST", &session.profile.encoding).await?,
                false,
            ),
        };
        let mut entries = Vec::new();
        for line in lines {
            if line.to_ascii_lowercase().contains("type=cdir;")
                || line.to_ascii_lowercase().contains("type=pdir;")
            {
                continue;
            }
            let file = if mlsd {
                suppaftp::list::ListParser::parse_mlsd(&line)
            } else {
                line.parse()
            }
            .map_err(|_| Msg::NATIVE_FTP_UNABLE_TO_INTERPRET_FTP_LIST.text())?;
            if matches!(file.name(), "." | "..") {
                continue;
            }
            path(file.name())?;
            if file.name().contains('/') {
                return Err(Msg::NATIVE_FTP_THE_PATH_IS_INCLUDED_IN.into());
            }
            let permissions = if mlsd {
                line.split(';')
                    .find_map(|p| p.strip_prefix("unix.mode="))
                    .and_then(|p| u32::from_str_radix(p, 8).ok())
            } else {
                None
            };
            entries.push(Entry {
                name: file.name().into(),
                directory: file.is_directory(),
                symlink: file.is_symlink(),
                size: Some(file.size() as u64),
                modified: file
                    .modified()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .and_then(|d| u32::try_from(d.as_secs()).ok()),
                permissions,
            });
        }
        let _ = ftp.quit().await;
        entries.sort_by(|a, b| b.directory.cmp(&a.directory).then(a.name.cmp(&b.name)));
        Ok(Listing {
            path: base,
            entries,
        })
    })
    .await
    .map_err(|_| Msg::NATIVE_FTP_FTP_LIST_RETRIEVAL_TIMED_OUT.text())?
}
pub async fn exists(ftp: &mut Stream, target: &str, encoding: &str) -> Result<bool> {
    path(target)?;
    let (directory, name) = target
        .rsplit_once('/')
        .ok_or(Msg::NATIVE_FTP_FTP_REQUIRES_AN_ABSOLUTE_PATH.text())?;
    let directory = if directory.is_empty() { "/" } else { directory };
    let names = tokio::time::timeout(
        Duration::from_secs(30),
        lines(ftp, &format!("NLST {directory}"), encoding),
    )
    .await
    .map_err(|_| Msg::NATIVE_FTP_THE_FTP_DESTINATION_TIMEOUT_HAS.text())??;
    Ok(names.iter().any(|p| p.rsplit('/').next() == Some(name)))
}

pub async fn change(session: &Session, operation: &str, target: &str, value: &str) -> Result<()> {
    path(target)?;
    let mut ftp = session.open().await?;
    match operation {
        "mkdir" => ftp.mkdir(target).await.map_err(failure)?,
        "rename" => {
            path(value)?;
            if exists(&mut ftp, value, &session.profile.encoding).await? {
                return Err(Msg::NATIVE_FTP_THE_TARGET_ITEM_ALREADY_EXISTS.into());
            }
            ftp.rename(target, value).await.map_err(failure)?;
        }
        "delete" => ftp.rm(target).await.map_err(failure)?,
        "rmdir" => ftp.rmdir(target).await.map_err(failure)?,
        "chmod" => {
            let mode = u32::from_str_radix(value, 8)
                .map_err(|_| Msg::NATIVE_FTP_ENTER_AN_OCTAL_PERMISSION_VALUE.text())?;
            if mode > 0o777 {
                return Err(Msg::NATIVE_FTP_PERMISSIONS_MUST_BE_BETWEEN000.into());
            }
            ftp.site(format!("CHMOD {mode:o} {target}"))
                .await
                .map_err(failure)?;
        }
        "newfile" => {
            if exists(&mut ftp, target, &session.profile.encoding).await? {
                return Err(Msg::NATIVE_FTP_THE_TARGET_FILE_ALREADY_EXISTS.into());
            }
            ftp.put_with_stream(target)
                .await
                .map_err(failure)?
                .finish()
                .await
                .map_err(failure)?;
        }
        _ => {
            return Err(Msg::NATIVE_FTP_FILE_OPERATION_NOT_SUPPORTED_BY.into());
        }
    };
    let _ = ftp.quit().await;
    Ok(())
}
