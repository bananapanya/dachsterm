//! Whether a name is taken on the server. Many servers leave dot files out of their listings, so a
//! name that is not listed is asked for directly. Taking it for free would write over the file.
use super::{Stream, failure, listing::lines, path};
use crate::{storage::Result, ui_text::MessageKey as Msg};
use std::time::Duration;
use suppaftp::{FtpError, FtpResult, Status};

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Found {
    Folder,
    File,
    /// Listed, but neither a folder to enter nor a file with a size, such as a broken link.
    Other,
}

/// `None` when the server only says that it does not know the command.
fn answer<T>(result: FtpResult<T>) -> Result<Option<bool>> {
    match result {
        Ok(_) => Ok(Some(true)),
        Err(FtpError::UnexpectedResponse(r)) if r.status == Status::FileUnavailable => {
            Ok(Some(false))
        }
        Err(FtpError::UnexpectedResponse(_) | FtpError::BadResponse) => Ok(None),
        Err(e) => Err(failure(e)),
    }
}
fn has(names: &[String], name: &str) -> bool {
    names.iter().any(|p| p.rsplit('/').next() == Some(name))
}

/// Finds what holds `target`, an absolute path. Leaves the connection in the root folder.
pub(crate) async fn find(ftp: &mut Stream, target: &str, encoding: &str) -> Result<Option<Found>> {
    path(target)?;
    let (directory, name) = target
        .rsplit_once('/')
        .ok_or(Msg::NATIVE_FTP_FTP_REQUIRES_AN_ABSOLUTE_PATH.text())?;
    let directory = if directory.is_empty() { "/" } else { directory };
    tokio::time::timeout(Duration::from_secs(30), async {
        if answer(ftp.cwd(target).await)? == Some(true) {
            // Some servers refuse to rename or remove a folder that a connection is in.
            let _ = answer(ftp.cwd("/").await)?;
            return Ok(Some(Found::Folder));
        }
        let size = answer(ftp.size(target).await)?;
        if size == Some(true) {
            return Ok(Some(Found::File));
        }
        let names = lines(ftp, &format!("NLST {directory}"), encoding).await?;
        if has(&names, name) {
            return Ok(Some(Found::Other));
        }
        if !name.starts_with('.') {
            return Ok(None);
        }
        // Not every server knows `-a`; the ones that do also list `.`.
        let all = lines(ftp, &format!("NLST -a {directory}"), encoding)
            .await
            .unwrap_or_default();
        if has(&all, name) {
            return Ok(Some(Found::Other));
        }
        if size == Some(false) || has(&all, ".") {
            return Ok(None);
        }
        Err(Msg::NATIVE_FTP_HIDDEN_NAME_UNKNOWN.into())
    })
    .await
    .map_err(|_| Msg::NATIVE_FTP_THE_FTP_DESTINATION_TIMEOUT_HAS.text())?
}
pub async fn exists(ftp: &mut Stream, target: &str, encoding: &str) -> Result<bool> {
    Ok(find(ftp, target, encoding).await?.is_some())
}
