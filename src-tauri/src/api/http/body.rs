use super::{
    INVALID,
    model::{Body, BodyKind},
};
use crate::{api::request::sensitive_name, failure::disk, storage::Result};
use futures_util::{StreamExt, TryStreamExt, stream};
use http_body_util::{BodyExt, StreamBody, combinators::UnsyncBoxBody};
use hyper::body::{Bytes, Frame};
use std::{io, path::Path};
use tokio::{
    fs::File,
    io::{AsyncRead, AsyncReadExt},
};
use tokio_util::io::ReaderStream;
use url::form_urlencoded;
use uuid::Uuid;

pub(super) type WireBody = UnsyncBoxBody<Bytes, io::Error>;
type Part = Box<dyn AsyncRead + Unpin + Send>;

pub(super) struct Payload {
    pub body: WireBody,
    pub content_type: Option<String>,
    pub length: u64,
    pub preview: String,
}
#[derive(Default)]
struct Parts {
    readers: Vec<Part>,
    length: u64,
}

pub(super) async fn attachment(root: &Path, relative: &str) -> Result<File> {
    let (root, relative) = (root.to_owned(), relative.to_owned());
    let path = tokio::task::spawn_blocking(move || {
        crate::api::files::resolve_attachment(&root, &relative)
    })
    .await
    .map_err(|_| INVALID.text())??;
    File::open(path).await.map_err(disk)
}

impl Parts {
    fn text(&mut self, bytes: Vec<u8>) {
        self.length += bytes.len() as u64;
        self.readers.push(Box::new(io::Cursor::new(bytes)));
    }
    async fn file(&mut self, root: &Path, relative: &str) -> Result<()> {
        let file = attachment(root, relative).await?;
        let len = file.metadata().await.map_err(disk)?.len();
        self.length = self.length.checked_add(len).ok_or(INVALID)?;
        self.readers.push(Box::new(file.take(len)));
        Ok(())
    }
    fn finish(self, content_type: Option<String>, preview: String) -> Payload {
        let data = stream::iter(self.readers)
            .flat_map(ReaderStream::new)
            .map_ok(Frame::data);
        Payload {
            // A stream of unknown length makes HTTP/1.1 send `Transfer-Encoding: chunked`, which
            // some servers refuse on a DELETE or OPTIONS that has no body at all.
            body: if self.length == 0 {
                http_body_util::Empty::new()
                    .map_err(|never| match never {})
                    .boxed_unsync()
            } else {
                StreamBody::new(data).boxed_unsync()
            },
            length: self.length,
            content_type,
            preview,
        }
    }
}

fn disposition(value: &str) -> Result<String> {
    if value.chars().any(char::is_control) {
        return Err(INVALID.into());
    }
    Ok(value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn field_preview<'a>(name: &str, value: &'a str, secret: &str) -> &'a str {
    if sensitive_name(name) || !secret.is_empty() && value.contains(secret) {
        super::MASK
    } else {
        value
    }
}

fn json_preview(text: &str) -> String {
    fn mask(value: &mut serde_json::Value) -> bool {
        let mut changed = false;
        match value {
            serde_json::Value::Object(fields) => {
                for (key, child) in fields {
                    if sensitive_name(key) {
                        *child = serde_json::Value::String(super::MASK.into());
                        changed = true;
                    } else {
                        changed |= mask(child);
                    }
                }
            }
            serde_json::Value::Array(items) => {
                for child in items {
                    changed |= mask(child);
                }
            }
            _ => {}
        }
        changed
    }
    match serde_json::from_str(text) {
        Ok(mut value) => {
            if mask(&mut value) {
                value.to_string()
            } else {
                text.into()
            }
        }
        Err(_) if sensitive_name(text) => super::MASK.into(),
        Err(_) => text.into(),
    }
}

impl Body {
    pub(super) async fn build(&self, root: &Path, include: bool, secret: &str) -> Result<Payload> {
        let mut parts = Parts::default();
        if !include {
            return Ok(parts.finish(None, String::new()));
        }
        let mut preview = String::new();
        let ty = match self.kind {
            BodyKind::None => None,
            BodyKind::Text | BodyKind::Json | BodyKind::Xml => {
                preview = if matches!(self.kind, BodyKind::Json) {
                    json_preview(&self.text)
                } else {
                    self.text.clone()
                };
                parts.text(self.text.as_bytes().to_vec());
                Some(
                    match self.kind {
                        BodyKind::Json => "application/json",
                        BodyKind::Xml => "application/xml",
                        _ => "text/plain; charset=utf-8",
                    }
                    .to_owned(),
                )
            }
            BodyKind::Form => {
                let mut form = form_urlencoded::Serializer::new(String::new());
                let mut display = form_urlencoded::Serializer::new(String::new());
                for row in self.rows.iter().filter(|row| row.enabled) {
                    form.append_pair(&row.name, &row.value);
                    display.append_pair(&row.name, field_preview(&row.name, &row.value, secret));
                }
                preview = display.finish();
                parts.text(form.finish().into_bytes());
                Some("application/x-www-form-urlencoded".to_owned())
            }
            BodyKind::Binary => {
                parts.file(root, &self.file).await?;
                preview = format!("@{}", self.file);
                Some("application/octet-stream".to_owned())
            }
            BodyKind::Multipart => {
                let boundary = format!("dachs-{}", Uuid::new_v4().simple());
                // Each file has an independent streaming reader. Bound the open descriptors.
                if self.rows.len() > 128 {
                    return Err(INVALID.into());
                }
                for row in self.rows.iter().filter(|row| row.enabled) {
                    let name = disposition(&row.name)?;
                    let mut head =
                        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"");
                    if let Some(path) = &row.file {
                        let filename = disposition(path.rsplit('/').next().unwrap_or(path))?;
                        head.push_str(&format!("; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"));
                        preview.push_str(&format!("{head}@{path}\r\n"));
                        parts.text(head.into_bytes());
                        parts.file(root, path).await?;
                        parts.text(b"\r\n".to_vec());
                    } else {
                        let content = format!("{head}\r\n\r\n{}\r\n", row.value);
                        preview.push_str(&format!(
                            "{head}\r\n\r\n{}\r\n",
                            field_preview(&row.name, &row.value, secret)
                        ));
                        parts.text(content.into_bytes());
                    }
                }
                let end = format!("--{boundary}--\r\n");
                preview.push_str(&end);
                parts.text(end.into_bytes());
                Some(format!("multipart/form-data; boundary={boundary}"))
            }
        };
        Ok(parts.finish(ty, preview))
    }
}
