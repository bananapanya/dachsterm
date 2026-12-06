use super::EXCHANGE;
use crate::{failure::disk, storage::Result};
use http_body_util::BodyExt;
use hyper::body::Incoming;
use std::path::Path;
use tempfile::NamedTempFile;
use tokio::{fs::File, io::AsyncWriteExt};

pub(super) struct Received {
    pub preview: Vec<u8>,
    pub size: u64,
    pub truncated: bool,
    pub complete: bool,
}

struct Output {
    temp: NamedTempFile,
    writer: File,
}
impl Output {
    async fn create(path: &Path) -> Result<Self> {
        let parent = path.parent().ok_or(super::INVALID)?.to_owned();
        tokio::task::spawn_blocking(move || {
            let temp = NamedTempFile::new_in(parent).map_err(disk)?;
            let writer = File::from_std(temp.reopen().map_err(disk)?);
            Ok(Self { temp, writer })
        })
        .await
        .map_err(|_| EXCHANGE)?
    }
    async fn finish(mut self, path: &Path) -> Result<()> {
        self.writer.flush().await.map_err(disk)?;
        self.writer.sync_all().await.map_err(disk)?;
        drop(self.writer);
        let path = path.to_owned();
        tokio::task::spawn_blocking(move || {
            self.temp
                .persist(path)
                .map(|_| ())
                .map_err(|e| disk(e.error))
        })
        .await
        .map_err(|_| EXCHANGE)?
    }
}

pub(super) async fn receive(
    mut body: Incoming,
    limit: usize,
    destination: Option<&Path>,
) -> Result<Received> {
    let mut output = if let Some(path) = destination {
        Some(Output::create(path).await?)
    } else {
        None
    };
    let mut preview = Vec::new();
    let mut size = 0u64;
    let complete = loop {
        let Some(frame) = body.frame().await else {
            break true;
        };
        let frame = frame.map_err(|_| EXCHANGE)?;
        let Some(data) = frame.data_ref() else {
            continue;
        };
        let room = limit - preview.len();
        size += data.len() as u64;
        preview.extend_from_slice(&data[..room.min(data.len())]);
        if let Some(output) = &mut output {
            output.writer.write_all(data).await.map_err(disk)?;
        } else if data.len() > room {
            break false;
        }
    };
    if let (Some(output), Some(path)) = (output, destination) {
        output.finish(path).await?;
    }
    let truncated = size > limit as u64;
    Ok(Received {
        preview,
        size,
        truncated,
        complete,
    })
}
