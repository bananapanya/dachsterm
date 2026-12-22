//! What a remote path is, on a server that has no command for it: read from its folder's listing.
use super::{Metadata, Source};
use crate::{
    ftp::{self, Found, Session, Stream},
    storage::Result,
    ui_text::MessageKey as Msg,
};

async fn stamp(ftp: &mut Stream, path: &str) -> Result<Source> {
    let size = ftp.size(path).await.map_err(ftp::failure)? as u64;
    let modified = ftp
        .mdtm(path)
        .await
        .map_err(|_| Msg::NATIVE_TRANSFER_QUEUE_FTP_TRANSFER_REQUIRES_SIZE_MDTM.text())?
        .to_string();
    Ok(Source { size, modified })
}

pub(super) async fn find(session: &Session, path: &str) -> Result<Option<Metadata>> {
    let (parent, name) = path
        .rsplit_once('/')
        .ok_or(Msg::NATIVE_TRANSFER_QUEUE_REMOTE_PATH_ERROR.text())?;
    let parent = if parent.is_empty() { "/" } else { parent };
    let listing = ftp::list(session, parent).await?;
    if listing.path.trim_end_matches('/') != parent.trim_end_matches('/') {
        return Err(Msg::NATIVE_TRANSFER_QUEUE_FTP_PATH_IS_INTERPRETED_AS.into());
    }
    let (directory, link) = match listing.entries.into_iter().find(|e| e.name == name) {
        Some(e) => (e.directory, e.symlink),
        // Only dot files are left out of listings, and asking takes another connection.
        None if !name.starts_with('.') => return Ok(None),
        None => {
            let mut ftp = session.open().await?;
            let found = ftp::find(&mut ftp, path, &session.profile.encoding).await?;
            let _ = ftp.quit().await;
            match found {
                None => return Ok(None),
                Some(Found::Folder) => (true, false),
                Some(Found::File) => (false, false),
                Some(Found::Other) => (false, true),
            }
        }
    };
    let source = if directory || link {
        None
    } else {
        let mut ftp = session.open().await?;
        let source = stamp(&mut ftp, path).await?;
        let _ = ftp.quit().await;
        Some(source)
    };
    Ok(Some(Metadata {
        directory,
        link,
        source,
    }))
}
