//! Per-exchange response previews live only in the measurement pane.
use super::super::{extraction::decode, request::sensitive_name};
use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::header::{CONTENT_TYPE, HeaderMap};
use serde::Serialize;

const BODY_PREVIEW: usize = 16 * 1024;
const HEADER_BUDGET: usize = 8 * 1024;

#[derive(Serialize)]
pub(super) struct ResponseHeader {
    name: String,
    value: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ResponseDetail {
    pub(super) headers: Vec<ResponseHeader>,
    content_type: String,
    pub(super) body: String,
    pub(super) encoding: &'static str,
    pub(super) bytes: usize,
    pub(super) truncated: bool,
    headers_truncated: bool,
}

pub(super) struct Capture {
    detail: ResponseDetail,
    decoding: HeaderMap,
    prefix: Vec<u8>,
}

impl Capture {
    pub(super) fn new(headers: &HeaderMap) -> Self {
        let mut decoding = HeaderMap::new();
        if let Some(value) = headers.get(CONTENT_TYPE).filter(|v| v.len() <= 512) {
            decoding.insert(CONTENT_TYPE, value.clone());
        }
        let content_type = decoding
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        let mut detail = ResponseDetail {
            content_type,
            headers: Vec::new(),
            body: String::new(),
            encoding: "text",
            bytes: 0,
            truncated: false,
            headers_truncated: false,
        };
        let mut budget = HEADER_BUDGET;
        for (name, raw) in headers {
            let value = if sensitive_name(name.as_str()) {
                "••••"
            } else {
                raw.to_str().unwrap_or("�")
            };
            let cost = name.as_str().len() + value.len();
            if detail.headers.len() >= 64 || cost > budget {
                detail.headers_truncated = true;
                continue;
            }
            detail.headers.push(ResponseHeader {
                name: name.to_string(),
                value: value.to_owned(),
            });
            budget -= cost;
        }
        Self {
            detail,
            decoding,
            prefix: Vec::new(),
        }
    }

    pub(super) fn add(&mut self, chunk: &[u8]) -> usize {
        self.detail.bytes += chunk.len();
        self.prefix
            .extend_from_slice(&chunk[..chunk.len().min(BODY_PREVIEW - self.prefix.len())]);
        self.detail.bytes
    }

    pub(super) fn finish(mut self, interrupted: bool) -> ResponseDetail {
        let mime = self
            .detail
            .content_type
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        self.detail.truncated = interrupted || self.detail.bytes > self.prefix.len();
        let text = mime.starts_with("text/")
            || mime.ends_with("+json")
            || mime.ends_with("+xml")
            || matches!(
                mime.as_str(),
                "application/json"
                    | "application/xml"
                    | "application/javascript"
                    | "application/graphql"
                    | "application/x-www-form-urlencoded"
                    | "application/ndjson"
                    | "application/x-ndjson"
            )
            || (mime.is_empty()
                && (encoding_rs::Encoding::for_bom(&self.prefix).is_some()
                    || !self
                        .prefix
                        .iter()
                        .any(|c| c.is_ascii_control() && !c.is_ascii_whitespace())));
        if text {
            let mut prefix = self.prefix.as_slice();
            // An incomplete final UTF-8 scalar at the sample boundary isn't a different encoding.
            if self.detail.truncated
                && let Err(error) = std::str::from_utf8(prefix)
                && error.error_len().is_none()
            {
                prefix = &prefix[..error.valid_up_to()];
            }
            self.detail.body = decode(prefix, &self.decoding);
        } else {
            self.detail.encoding = "base64";
            self.detail.body = STANDARD.encode(&self.prefix);
        }
        self.detail
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::header::{HeaderValue, SET_COOKIE};

    #[test]
    fn preserves_duplicate_headers_masks_cookies_and_keeps_only_the_preview() {
        let mut headers = HeaderMap::new();
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("text/plain; charset=utf-8"),
        );
        headers.append("x-label", HeaderValue::from_static("first"));
        headers.append("x-label", HeaderValue::from_static("second"));
        headers.insert(SET_COOKIE, HeaderValue::from_static("fixture=result"));
        let mut capture = Capture::new(&headers);
        capture.add(&vec![b'x'; BODY_PREVIEW - 1]);
        capture.add("주문".as_bytes());
        let output = capture.finish(false);
        assert_eq!(output.encoding, "text");
        assert_eq!(output.body, "x".repeat(BODY_PREVIEW - 1));
        assert_eq!(output.bytes, BODY_PREVIEW + 5);
        assert!(output.truncated);
        let values: Vec<_> = output
            .headers
            .iter()
            .filter(|h| h.name == "x-label")
            .map(|h| h.value.as_str())
            .collect();
        assert_eq!(values, ["first", "second"]);
        assert_eq!(
            output
                .headers
                .iter()
                .find(|h| h.name == "set-cookie")
                .unwrap()
                .value,
            "••••"
        );
    }

    #[test]
    fn binary_and_incomplete_exchanges_keep_the_bytes_that_arrived() {
        let mut headers = HeaderMap::new();
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("application/octet-stream"),
        );
        let mut capture = Capture::new(&headers);
        capture.add(&[0, 255, 1]);
        let detail = capture.finish(true);
        assert_eq!(detail.body, "AP8B");
        assert_eq!(detail.encoding, "base64");
        assert_eq!(detail.bytes, 3);
        assert!(detail.truncated);
    }
}
