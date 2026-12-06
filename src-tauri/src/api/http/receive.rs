use super::EXCHANGE;
use crate::{failure::disk, storage::Result};
use async_compression::tokio::bufread::{BrotliDecoder, GzipDecoder, ZlibDecoder};
use futures_util::TryStreamExt;
use http_body_util::BodyExt;
use hyper::{
    HeaderMap,
    body::{Body, Incoming},
    header::CONTENT_ENCODING,
};
use std::path::Path;
use tempfile::NamedTempFile;
use tokio::{
    fs::File,
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader},
};
use tokio_util::io::StreamReader;

pub(super) struct Received {
    pub preview: Vec<u8>,
    pub size: u64,
    pub decoded: bool,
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

type Reader = Box<dyn AsyncRead + Unpin + Send>;

fn reader(body: Incoming, headers: &HeaderMap) -> (Reader, bool) {
    let empty = body.is_end_stream();
    let stream = body.into_data_stream().map_err(std::io::Error::other);
    let mut input: Reader = Box::new(StreamReader::new(stream));
    let mut encodings = Vec::new();
    for value in headers.get_all(CONTENT_ENCODING) {
        let Ok(value) = value.to_str() else {
            return (input, false);
        };
        for encoding in value.split(',').map(str::trim) {
            if encoding.eq_ignore_ascii_case("identity") {
                continue;
            }
            if encodings.len() >= 4
                || !["gzip", "deflate", "br"]
                    .iter()
                    .any(|v| v.eq_ignore_ascii_case(encoding))
            {
                // Preserve the original bytes for unsupported encodings.
                return (input, false);
            }
            encodings.push(encoding.to_ascii_lowercase());
        }
    }
    let decoded = !encodings.is_empty();
    if !empty {
        for encoding in encodings.into_iter().rev() {
            let buf = BufReader::new(input);
            input = match encoding.as_str() {
                "gzip" => {
                    let mut decoder = GzipDecoder::new(buf);
                    decoder.multiple_members(true);
                    Box::new(decoder)
                }
                "deflate" => Box::new(ZlibDecoder::new(buf)),
                _ => Box::new(BrotliDecoder::new(buf)),
            };
        }
    }
    (input, decoded)
}

pub(super) async fn receive(
    body: Incoming,
    headers: &HeaderMap,
    limit: usize,
    destination: Option<&Path>,
) -> Result<Received> {
    let mut output = if let Some(path) = destination {
        Some(Output::create(path).await?)
    } else {
        None
    };
    let (mut reader, decoded) = reader(body, headers);
    let mut buffer = vec![0u8; 32 * 1024];
    let mut preview = Vec::new();
    let mut size = 0u64;
    let complete = loop {
        let n = reader.read(&mut buffer).await.map_err(|_| EXCHANGE)?;
        if n == 0 {
            break true;
        }
        let room = limit - preview.len();
        size += n as u64;
        preview.extend_from_slice(&buffer[..room.min(n)]);
        if n > room && decoded && output.is_some() {
            return Err(crate::ui_text::MessageKey::NATIVE_API_HTTP_DECODE_LIMIT.into());
        }
        if let Some(output) = &mut output {
            output.writer.write_all(&buffer[..n]).await.map_err(disk)?;
        } else if n > room {
            break false;
        }
    };
    if let (Some(output), Some(path)) = (output, destination) {
        output.finish(path).await?;
    }
    Ok(Received {
        preview,
        size,
        decoded,
        truncated: size > limit as u64,
        complete,
    })
}
