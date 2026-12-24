use crate::storage::{Profile, Result};
use crate::ui_text::MessageKey as Msg;
use std::{sync::Arc, time::Duration};
use suppaftp::{
    tokio::{AsyncRustlsConnector, AsyncRustlsFtpStream},
    tokio_rustls::rustls::ClientConfig,
    types::FileType,
};
use tokio::{io::AsyncReadExt, sync::watch};
use zeroize::Zeroizing;
pub type Stream = AsyncRustlsFtpStream;
pub struct Session {
    pub profile: Profile,
    secret: Zeroizing<String>,
    /// Read once: a folder transfer logs in many times per file, and the PC's certificates are
    /// slow to load.
    tls: tokio::sync::OnceCell<Arc<ClientConfig>>,
}
#[derive(Debug)]
struct Encoding(String);
impl suppaftp::Encoding for Encoding {
    fn encode(&self, text: &str) -> std::io::Result<Vec<u8>> {
        crate::encoding::encode(text, &self.0).map_err(std::io::Error::other)
    }
    fn decode(&self, bytes: &[u8]) -> String {
        crate::encoding::get(&self.0)
            .expect("validated encoding")
            .decode_without_bom_handling(bytes)
            .0
            .into_owned()
    }
}
fn protocol_failure(error: suppaftp::FtpError) -> String {
    protocol_details(&error)
}
fn protocol_details(error: &suppaftp::FtpError) -> String {
    let category = match error {
        suppaftp::FtpError::ConnectionError(e) => {
            Msg::NATIVE_FTP_CONNECTION.format(&[("value1", &format_args!("{:?}", e.kind()))])
        }
        suppaftp::FtpError::UnexpectedResponse(r) => {
            Msg::NATIVE_FTP_SERVER_RESPONSE.format(&[("value1", &(r.status as u32))])
        }
        suppaftp::FtpError::SecureError(_) => "TLS".into(),
        _ => Msg::NATIVE_FTP_PROTOCOL.into(),
    };
    Msg::NATIVE_FTP_FTP_OPERATION_FAILED_PLEASE_CHECK.format(&[("category", &category)])
}
pub(crate) fn failure(error: impl std::error::Error + 'static) -> String {
    let error = &error as &dyn std::error::Error;
    if let Some(error) = error.downcast_ref::<suppaftp::FtpError>() {
        return protocol_details(error);
    }
    if let Some(error) = error.downcast_ref::<std::io::Error>() {
        return Msg::NATIVE_FTP_FTP_INPUT_OUTPUT_FAILED
            .format(&[("value1", &format_args!("{:?}", error.kind()))]);
    }
    Msg::NATIVE_FTP_FTP_OPERATION_FAILED_PLEASE_CHECK_CONNECTION.into()
}
pub fn path(value: &str) -> Result<()> {
    crate::sftp::path(value)?;
    if value.contains(['\r', '\n']) {
        return Err(Msg::NATIVE_FTP_FTP_PATHS_CANNOT_CONTAIN_LINE.into());
    }
    Ok(())
}
impl Session {
    pub async fn open(&self) -> Result<Stream> {
        tokio::time::timeout(Duration::from_secs(self.profile.timeout), async {
            let mut ftp = Stream::connect((self.profile.host.as_str(), self.profile.port))
                .await
                .map_err(failure)?;
            ftp.set_passive_nat_workaround(true); // Data peer must be the control peer, never the supplied PASV host.
            if self.profile.protocol == "ftps" {
                let config = self
                    .tls
                    .get_or_try_init(|| self.tls_config())
                    .await?
                    .clone();
                let connector = suppaftp::tokio_rustls::TlsConnector::from(config);
                ftp = ftp
                    .into_secure(AsyncRustlsConnector::from(connector), &self.profile.host)
                    .await
                    .map_err(|_| Msg::NATIVE_FTP_FTPS_CERTIFICATE_OR_TLS_CONNECTION.text())?;
            }
            ftp.set_encoding(Encoding(self.profile.encoding.clone()))
                .await;
            ftp.login(self.profile.username.as_str(), self.secret.as_str())
                .await
                .map_err(|_| Msg::NATIVE_FTP_FTP_AUTHENTICATION_WAS_REJECTED.text())?;
            ftp.transfer_type(FileType::Binary).await.map_err(failure)?;
            let _ = ftp
                .opts(
                    "UTF8",
                    Some(if self.profile.encoding == "utf-8" {
                        "ON"
                    } else {
                        "OFF"
                    }),
                )
                .await;
            Ok(ftp)
        })
        .await
        .map_err(|_| Msg::NATIVE_FTP_FTP_CONNECTION_TIMED_OUT.text())?
    }
    async fn tls_config(&self) -> Result<Arc<ClientConfig>> {
        let mut roots = suppaftp::tokio_rustls::rustls::RootCertStore::empty();
        let native = tokio::task::spawn_blocking(rustls_native_certs::load_native_certs)
            .await
            .map_err(failure)?;
        roots.add_parsable_certificates(native.certs);
        if !self.profile.tls_ca_path.is_empty() {
            let file = tokio::fs::File::open(&self.profile.tls_ca_path)
                .await
                .map_err(|_| Msg::NATIVE_FTP_UNABLE_TO_READ_TLS_CA.text())?;
            let mut cert = Vec::new();
            file.take(1024 * 1024 + 1)
                .read_to_end(&mut cert)
                .await
                .map_err(failure)?;
            if cert.len() > 1024 * 1024 {
                return Err(Msg::NATIVE_FTP_TLS_CA_FILE_IS_TOO.into());
            }
            use suppaftp::tokio_rustls::rustls::pki_types::{CertificateDer, pem::PemObject};
            let certificates = CertificateDer::pem_slice_iter(&cert)
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| Msg::NATIVE_FTP_TLS_CA_CERTIFICATE_FORMAT_ERROR.text())?;
            if certificates.is_empty() {
                return Err(Msg::NATIVE_FTP_TLS_CA_CERTIFICATE_IS_MISSING.into());
            }
            for certificate in certificates {
                roots
                    .add(certificate)
                    .map_err(|_| Msg::NATIVE_FTP_TLS_CA_CERTIFICATE_FORMAT_ERROR.text())?;
            }
        }
        if roots.is_empty() {
            return Err(Msg::NATIVE_FTP_FAILED_TO_LOAD_TRUSTED_TLS.into());
        }
        let config = ClientConfig::builder()
            .with_root_certificates(roots)
            .with_no_client_auth();
        Ok(Arc::new(config))
    }
}
pub async fn run(
    manager: Arc<crate::ssh::Connections>,
    id: String,
    profile: Profile,
    secret: Zeroizing<String>,
    sink: crate::ssh::Sink,
    mut stop: watch::Receiver<bool>,
    store: Arc<crate::storage::Store>,
) -> Result<()> {
    let session = Arc::new(Session {
        profile: profile.clone(),
        secret,
        tls: Default::default(),
    });
    let mut ftp = session.open().await?;
    manager.ftp.lock().unwrap().insert(id.clone(), session);
    store.touch(&profile.id)?;
    sink(crate::ssh::Event::State {
        status: "connected".into(),
        message: if profile.protocol == "ftps" {
            Msg::NATIVE_FTP_FTPS_CONNECTED_TLS_PROTECTED.text()
        } else {
            Msg::NATIVE_FTP_FTP_CONNECTED_UNENCRYPTED_CONNECTION.text()
        }
        .into(),
    })?;
    loop {
        tokio::select! {_=stop.changed()=>break,_=tokio::time::sleep(Duration::from_secs(profile.keepalive))=>{
            tokio::time::timeout(Duration::from_secs(profile.timeout),ftp.noop()).await.map_err(|_|Msg::NATIVE_FTP_NO_RESPONSE_FROM_FTP_SERVER.text())?.map_err(failure)?;
        }}
    }
    let _ = tokio::time::timeout(Duration::from_secs(2), ftp.quit()).await;
    Ok(())
}
mod listing;
mod presence;
pub use listing::{change, list};
pub use presence::exists;
pub(crate) use presence::{Found, find};

pub(crate) async fn transfer_source(
    session: &Session,
    plan: &crate::sftp::Plan,
) -> Result<crate::sftp::Source> {
    if plan.upload {
        let metadata = tokio::fs::metadata(&plan.local).await.map_err(failure)?;
        if !metadata.is_file() {
            return Err(Msg::NATIVE_FTP_ONLY_REGULAR_FILES_CAN_BE.into());
        }
        Ok(crate::sftp::Source {
            size: metadata.len(),
            modified: metadata
                .modified()
                .map_err(failure)?
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(failure)?
                .as_nanos()
                .to_string(),
        })
    } else {
        let mut ftp = session.open().await?;
        path(&plan.remote)?;
        let size = ftp.size(&plan.remote).await.map_err(failure)? as u64;
        let modified = ftp
            .mdtm(&plan.remote)
            .await
            .map_err(|_| Msg::NATIVE_FTP_FTP_RESUME_REQUIRES_SUPPORT_FOR.text())?
            .to_string();
        let _ = ftp.quit().await;
        Ok(crate::sftp::Source { size, modified })
    }
}
pub(crate) async fn transfer(
    session: &Session,
    plan: &crate::sftp::Plan,
    progress: impl Fn(u64, u64),
    committing: &std::sync::atomic::AtomicBool,
    cancelled: watch::Receiver<bool>,
) -> Result<()> {
    use tokio::io::{AsyncSeekExt, AsyncWriteExt};
    let original = plan
        .source
        .as_ref()
        .ok_or(Msg::NATIVE_FTP_NO_SOURCE_INFORMATION_AVAILABLE.text())?;
    let total = original.size;
    let mut ftp = session.open().await?;
    path(&plan.remote)?;
    let mut buffer = vec![0; 65536];
    if plan.upload {
        if exists(&mut ftp, &plan.remote, &session.profile.encoding).await? {
            return Err(Msg::NATIVE_FTP_THE_TARGET_FILE_ALREADY_EXISTS_THE.into());
        }
        let temp = format!("{}.dachsterm-{}.part", plan.remote, plan.view.id);
        let offset = if exists(&mut ftp, &temp, &session.profile.encoding).await? {
            ftp.size(&temp).await.map_err(failure)? as u64
        } else {
            0
        };
        if offset > total {
            return Err(Msg::NATIVE_FTP_THE_PARTIAL_FILE_IS_LARGER.into());
        }
        let mut input = tokio::fs::File::open(&plan.local).await.map_err(failure)?;
        if offset > 0 {
            let mut check = ftp.retr_as_stream(&temp).await.map_err(failure)?;
            crate::sftp::prefix(&mut input, &mut check, offset).await?;
            if check.read(&mut buffer[..1]).await.map_err(|e| {
                Msg::NATIVE_FTP_FTP_PARTIAL_FILE_EOF_CHECK
                    .format(&[("value1", &format_args!("{:?}", e.kind()))])
            })? != 0
            {
                return Err(Msg::NATIVE_FTP_THE_PARTIAL_FILE_SIZE_HAS.into());
            }
            tokio::time::timeout(Duration::from_secs(15), check.finish())
                .await
                .map_err(|_| Msg::NATIVE_FTP_FTP_PARTIAL_FILE_VERIFICATION_RESPONSE.text())?
                .map_err(protocol_failure)?;
            ftp.resume_transfer(
                usize::try_from(offset)
                    .map_err(|_| Msg::NATIVE_FTP_FTP_OFFSET_RANGE_ERROR.text())?,
            )
            .await
            .map_err(|_| Msg::NATIVE_FTP_THE_FTP_SERVER_DOES_NOT.text())?;
        }
        let mut output = ftp.put_with_stream(&temp).await.map_err(failure)?;
        let mut done = offset;
        progress(done, total);
        while done < total {
            if *cancelled.borrow() {
                break;
            }
            let amount = (total - done).min(buffer.len() as u64) as usize;
            let n = input.read(&mut buffer[..amount]).await.map_err(failure)?;
            if n == 0 {
                return Err(Msg::NATIVE_FTP_THE_SOURCE_HAS_SHORTENED_TRANSFER.into());
            }
            output.write_all(&buffer[..n]).await.map_err(failure)?;
            done += n as u64;
            progress(done, total);
        }
        tokio::time::timeout(Duration::from_secs(15), output.finish())
            .await
            .map_err(|_| Msg::NATIVE_FTP_FTP_UPLOAD_COMPLETED_RESPONSE_TIMEOUT.text())?
            .map_err(protocol_failure)?;
        if *cancelled.borrow() {
            return Err(Msg::NATIVE_FTP_PAUSED_FTP_PARTIAL_FILE_PRESERVED.into());
        }
        if &transfer_source(session, plan).await? != original {
            return Err(Msg::NATIVE_FTP_TRANSFER_IN_PROGRESS_SOURCE_CHANGED.into());
        }
        if ftp.size(&temp).await.map_err(failure)? as u64 != total {
            return Err(Msg::NATIVE_FTP_SERVER_FAILED_TO_HANDLE_RESUME.into());
        }
        if exists(&mut ftp, &plan.remote, &session.profile.encoding).await? {
            return Err(Msg::NATIVE_FTP_DESTINATION_FILE_HAS_BEEN_CREATED.into());
        }
        committing.store(true, std::sync::atomic::Ordering::SeqCst);
        ftp.rename(&temp, &plan.remote).await.map_err(failure)?;
    } else {
        if tokio::fs::symlink_metadata(&plan.local).await.is_ok() {
            return Err(Msg::NATIVE_FTP_LOCAL_DESTINATION_ALREADY_EXISTS.into());
        }
        let temp = plan
            .local
            .with_file_name(format!(".dachsterm-{}.part", plan.view.id));
        let metadata = tokio::fs::symlink_metadata(&temp).await;
        let offset = match &metadata {
            Ok(m) => {
                if !m.is_file() {
                    return Err(Msg::NATIVE_FTP_PARTIAL_FILE_IS_NOT_A.into());
                }
                m.len()
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
            Err(e) => {
                return Err(Msg::NATIVE_FTP_LOCAL_FILE_CHECK_FAILED
                    .format(&[("value1", &format_args!("{:?}", e.kind()))]));
            }
        };
        if offset > total {
            return Err(Msg::NATIVE_FTP_THE_PARTIAL_FILE_IS_LARGER.into());
        }
        if offset > 0 {
            let mut partial = tokio::fs::File::open(&temp).await.map_err(failure)?;
            let mut check = ftp.retr_as_stream(&plan.remote).await.map_err(failure)?;
            crate::sftp::prefix(&mut partial, &mut check, offset).await?;
            if offset == total {
                if check.read(&mut buffer[..1]).await.map_err(|e| {
                    Msg::NATIVE_FTP_FTP_PARTIAL_FILE_EOF_CHECK
                        .format(&[("value1", &format_args!("{:?}", e.kind()))])
                })? != 0
                {
                    return Err(Msg::NATIVE_FTP_REMOTE_FILE_SIZE_HAS_CHANGED.into());
                }
                check.finish().await.map_err(failure)?;
            } else {
                // Do not reuse a control stream after a partial RETR. Servers may
                // race a queued 226 with ABOR's 225; a fresh session has no stale
                // replies to misinterpret as the REST response.
                let _ = tokio::time::timeout(Duration::from_secs(10), ftp.abort(check)).await;
                drop(ftp);
                ftp = session.open().await?;
            }
            ftp.resume_transfer(
                usize::try_from(offset)
                    .map_err(|_| Msg::NATIVE_FTP_FTP_OFFSET_RANGE_ERROR.text())?,
            )
            .await
            .map_err(|_| Msg::NATIVE_FTP_FTP_SERVER_DOES_NOT_SUPPORT.text())?;
        }
        let mut input = ftp.retr_as_stream(&plan.remote).await.map_err(failure)?;
        let mut options = tokio::fs::OpenOptions::new();
        options.write(true);
        if metadata.is_err() {
            options.create_new(true);
        }
        #[cfg(unix)]
        {
            options.mode(0o600);
        }
        let mut output = options.open(&temp).await.map_err(failure)?;
        output
            .seek(std::io::SeekFrom::Start(offset))
            .await
            .map_err(failure)?;
        let mut done = offset;
        progress(done, total);
        while done < total {
            if *cancelled.borrow() {
                break;
            }
            let amount = (total - done).min(buffer.len() as u64) as usize;
            let n = input.read(&mut buffer[..amount]).await.map_err(failure)?;
            if n == 0 {
                return Err(Msg::NATIVE_FTP_FTP_SOURCE_HAS_SHORTENED.into());
            }
            output.write_all(&buffer[..n]).await.map_err(failure)?;
            done += n as u64;
            progress(done, total);
        }
        if *cancelled.borrow() {
            let _ = tokio::time::timeout(Duration::from_secs(10), ftp.abort(input)).await;
            output.sync_all().await.map_err(failure)?;
            return Err(Msg::NATIVE_FTP_PAUSED_FTP_PARTIAL_FILE_PRESERVED.into());
        }
        if input.read(&mut buffer[..1]).await.map_err(failure)? != 0 {
            return Err(Msg::NATIVE_FTP_FTP_SOURCE_SIZE_OR_RESUME.into());
        }
        input.finish().await.map_err(failure)?;
        output.sync_all().await.map_err(failure)?;
        drop(output);
        if &transfer_source(session, plan).await? != original {
            return Err(Msg::NATIVE_FTP_FTP_SOURCE_HAS_CHANGED_PARTIAL.into());
        }
        committing.store(true, std::sync::atomic::Ordering::SeqCst);
        crate::place_file::without_replacing(&temp, &plan.local)
            .await
            .map_err(|_| Msg::NATIVE_FTP_CANNOT_COMPLETE_TRANSFER_WITHOUT_OVERWRITING.text())?;
    }
    let _ = ftp.quit().await;
    Ok(())
}

pub async fn batch(
    session: &Session,
    operation: &str,
    paths: &[String],
    directory: &str,
) -> Result<crate::file_ops::Outcome> {
    use tokio::io::AsyncWriteExt;
    let mut outcome = crate::file_ops::Outcome {
        completed: Vec::new(),
        errors: Vec::new(),
    };
    if paths.is_empty() || paths.len() > 1000 || !["copy", "move", "delete"].contains(&operation) {
        return Err(Msg::NATIVE_FTP_FTP_FILE_OPERATION_ERROR.into());
    }
    let mut ftp = session.open().await?;
    ftp.cwd(directory).await.map_err(failure)?;
    let base = ftp.pwd().await.map_err(failure)?;
    path(&base)?;
    for source in paths {
        let result: Result<()> = async {
            path(source)?;
            let (parent, name) = source
                .trim_end_matches('/')
                .rsplit_once('/')
                .ok_or(Msg::NATIVE_FTP_ABSOLUTE_PATH_IS_REQUIRED.text())?;
            if name.is_empty() || matches!(name, "." | "..") {
                return Err(Msg::NATIVE_FTP_CANNOT_MODIFY_ROOT_ITEM.into());
            }
            let listing = list(session, if parent.is_empty() { "/" } else { parent }).await?;
            let first = listing
                .entries
                .into_iter()
                .find(|e| e.name == name)
                .ok_or(Msg::NATIVE_FTP_SOURCE_ITEM_DOES_NOT_EXIST.text())?;
            let source = format!("{}/{}", listing.path.trim_end_matches('/'), name);
            let mut target = format!("{}/{}", base.trim_end_matches('/'), name);
            if operation == "copy" && target == source {
                for n in 1..1000 {
                    let candidate = Msg::NATIVE_FTP_COPY.format(&[("target", &target), ("n", &n)]);
                    if !exists(&mut ftp, &candidate, &session.profile.encoding).await? {
                        target = candidate;
                        break;
                    }
                }
            }
            if operation != "delete"
                && (target == source || target.starts_with(&format!("{source}/")))
            {
                return Err(Msg::NATIVE_FTP_CANNOT_PASTE_INTO_SOURCE_OR.into());
            }
            if operation == "move" {
                if exists(&mut ftp, &target, &session.profile.encoding).await? {
                    return Err(Msg::NATIVE_FTP_THE_TARGET_ITEM_ALREADY_EXISTS.into());
                }
                ftp.rename(&source, &target).await.map_err(failure)?;
                return Ok(());
            }
            let mut queue = vec![(source, String::new(), first)];
            let mut nodes = Vec::new();
            while let Some((source, relative, entry)) = queue.pop() {
                if nodes.len() + queue.len() > 20000 || relative.matches('/').count() > 64 {
                    return Err(Msg::NATIVE_FTP_FILE_OPERATIONS_ARE_LIMITED_TO.into());
                }
                if entry.directory && !entry.symlink {
                    let children = list(session, &source).await?;
                    if children.path.trim_end_matches('/') != source.trim_end_matches('/') {
                        return Err(Msg::NATIVE_FTP_FTP_FOLDER_PATH_HAS_BEEN.into());
                    }
                    for child in children.entries {
                        let child_path = format!("{source}/{}", child.name);
                        let rel = if relative.is_empty() {
                            child.name.clone()
                        } else {
                            format!("{relative}/{}", child.name)
                        };
                        queue.push((child_path, rel, child));
                    }
                }
                nodes.push((source, relative, entry));
            }
            if operation == "delete" {
                for (source, _, entry) in nodes.iter().rev() {
                    if entry.directory && !entry.symlink {
                        ftp.rmdir(source).await
                    } else {
                        ftp.rm(source).await
                    }
                    .map_err(failure)?;
                }
                return Ok(());
            }
            if nodes.iter().any(|(_, _, e)| e.symlink) {
                return Err(Msg::NATIVE_FTP_FTP_SYMBOLIC_LINK_COPYING_IS.into());
            }
            if exists(&mut ftp, &target, &session.profile.encoding).await? {
                return Err(Msg::NATIVE_FTP_THE_TARGET_ITEM_ALREADY_EXISTS.into());
            }
            let staging = format!("{target}.dachsterm-{}.part", uuid::Uuid::new_v4());
            let mut created = Vec::new();
            let copied: Result<()> = async {
                for (source, relative, entry) in &nodes {
                    let dest = if relative.is_empty() {
                        staging.clone()
                    } else {
                        format!("{staging}/{relative}")
                    };
                    if entry.directory {
                        ftp.mkdir(&dest).await.map_err(failure)?;
                        created.push((dest, true));
                    } else {
                        let mut reader = session.open().await?;
                        let mut input = reader.retr_as_stream(source).await.map_err(failure)?;
                        let mut output = ftp.put_with_stream(&dest).await.map_err(failure)?;
                        created.push((dest, false));
                        let count = tokio::io::copy(&mut input, &mut output)
                            .await
                            .map_err(failure)?;
                        input.finish().await.map_err(failure)?;
                        output.flush().await.map_err(failure)?;
                        output.finish().await.map_err(failure)?;
                        if Some(count) != entry.size {
                            return Err(Msg::NATIVE_FTP_FTP_SOURCE_SIZE_CHANGED_DURING.into());
                        }
                        let _ = reader.quit().await;
                    }
                }
                if exists(&mut ftp, &target, &session.profile.encoding).await? {
                    return Err(Msg::NATIVE_FTP_A_NEW_DESTINATION_ITEM_APPEARED.into());
                }
                ftp.rename(&staging, &target).await.map_err(failure)?;
                Ok(())
            }
            .await;
            if copied.is_err() {
                for (path, directory) in created.into_iter().rev() {
                    if directory {
                        let _ = ftp.rmdir(path).await;
                    } else {
                        let _ = ftp.rm(path).await;
                    }
                }
            }
            copied
        }
        .await;
        match result {
            Ok(()) => outcome.completed.push(source.clone()),
            Err(error) => outcome.errors.push(format!("{source}: {error}")),
        }
    }
    let _ = ftp.quit().await;
    Ok(outcome)
}
