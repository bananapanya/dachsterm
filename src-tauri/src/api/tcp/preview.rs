//! Preview the literal editor input using the live sender's payload and framing codecs.
use super::{
    INVALID, Result,
    codec::{Encoding, Framing, show_hex},
    layout::{self, Layout},
};
use crate::ui_text::MessageKey as Msg;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{self, Write};

const HEX_BYTES: usize = 4096;
const FIELD_BYTES: usize = 64 * 1024;

// Count the escaped JSON bytes without allocating another copy of the decoded fields.
struct FieldSpace(usize);
impl Write for FieldSpace {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self
            .0
            .checked_sub(bytes.len())
            .ok_or(io::ErrorKind::WriteZero)?;
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[derive(Deserialize)]
pub struct PreviewConfig {
    encoding: Encoding,
    framing: Framing,
}

#[derive(Deserialize)]
pub struct PreviewLayout {
    fields: Layout,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagePreview {
    payload_bytes: usize,
    wire_bytes: usize,
    hex: String,
    fields: Option<Value>,
    field_error: Option<String>,
    truncated: bool,
}

fn explain_invalid(error: String, context: Msg) -> String {
    if error == INVALID.text() {
        context.into()
    } else {
        error
    }
}

fn preview(
    config: PreviewConfig,
    layout: Option<&Layout>,
    mode: &str,
    mut value: Value,
) -> Result<MessagePreview> {
    let hint = match mode {
        "layout" => {
            let fields = layout.ok_or(Msg::NATIVE_API_TCP_PREVIEW_LAYOUT)?;
            layout::validate(fields, 0, &mut 512)
                .and_then(|()| layout::defaults(fields, &mut value))
                .map_err(|e| explain_invalid(e, Msg::NATIVE_API_TCP_PREVIEW_LAYOUT))?;
            Msg::NATIVE_API_TCP_PREVIEW_LAYOUT
        }
        "hex" => Msg::NATIVE_API_TCP_PREVIEW_HEX,
        "text" => Msg::NATIVE_API_TCP_PREVIEW_ENCODING,
        _ => return Err(INVALID.into()),
    };
    let payload = config
        .encoding
        .payload(layout, mode, &value)
        .map_err(|e| explain_invalid(e, hint))?;
    let payload_bytes = payload.len();
    let (fields, field_error) = match layout
        .map(|rows| layout::decode(rows, &payload, config.encoding))
        .transpose()
    {
        Ok(Some(fields)) if serde_json::to_writer(FieldSpace(FIELD_BYTES), &fields).is_err() => {
            (None, Some(Msg::NATIVE_API_TCP_PREVIEW_FIELD_LIMIT.into()))
        }
        Ok(fields) => (fields, None),
        Err(error) => (
            None,
            Some(explain_invalid(error, Msg::NATIVE_API_TCP_PREVIEW_FIELDS)),
        ),
    };
    let wire = config
        .framing
        .compile()
        .and_then(|frame| frame.wrap(payload))
        .map_err(|e| explain_invalid(e, Msg::NATIVE_API_TCP_PREVIEW_FRAMING))?;
    Ok(MessagePreview {
        payload_bytes,
        wire_bytes: wire.len(),
        hex: show_hex(&wire[..wire.len().min(HEX_BYTES)]),
        fields,
        field_error,
        truncated: wire.len() > HEX_BYTES,
    })
}

#[tauri::command]
pub async fn api_tcp_preview(
    config: PreviewConfig,
    layout: Option<PreviewLayout>,
    mode: String,
    value: Value,
) -> Result<MessagePreview> {
    tauri::async_runtime::spawn_blocking(move || {
        preview(config, layout.as_ref().map(|l| &l.fields), &mode, value)
    })
    .await
    .map_err(|_| Msg::NATIVE_BLOCKING_THE_WORK_STOPPED_BEFORE_IT.text())?
}

#[cfg(test)]
mod tests {
    use super::super::codec::LengthFormat;
    use super::*;
    use serde_json::json;

    fn config(encoding: Encoding, framing: Framing) -> PreviewConfig {
        PreviewConfig { encoding, framing }
    }

    #[test]
    fn fixed_layout_defaults_and_repeats_use_the_same_payload_as_raw_input() {
        let layout: Layout = serde_json::from_value(json!([
            {"name":"length","kind":"total","width":2},
            {"name":"count","kind":"number","width":1,"default":"1"},
            {"name":"items","kind":"group","countField":"count","fields":[{"name":"label","width":3,"default":"한"}]}
        ])).unwrap();
        for (mode, input) in [
            ("layout", json!({"items":[{}]})),
            ("text", json!("061한 ")),
            ("hex", json!("30 36 31 C7 D1 20")),
        ] {
            let result = preview(
                config(
                    Encoding::EucKr,
                    Framing::Length {
                        width: 2,
                        format: LengthFormat::Be,
                        includes_header: true,
                    },
                ),
                Some(&layout),
                mode,
                input,
            )
            .unwrap();
            assert_eq!((result.payload_bytes, result.wire_bytes), (6, 8));
            assert_eq!(result.hex, "0008303631C7D120");
            assert_eq!(
                result.fields,
                Some(json!({"length":"06","count":"1","items":[{"label":"한"}]}))
            );
            assert!(result.field_error.is_none());
            assert!(!result.truncated);
        }
    }

    #[test]
    fn distinguish_invalid_payload_framing_and_optional_decoding() {
        let fields: Layout =
            serde_json::from_value(json!([{"name":"n","width":2,"kind":"number"}])).unwrap();
        let bytes = preview(
            config(Encoding::Cp949, Framing::Delimiter { hex: "0d0a".into() }),
            Some(&fields),
            "text",
            json!("뷁"),
        )
        .unwrap();
        assert_eq!((bytes.payload_bytes, bytes.wire_bytes), (2, 4));
        assert_eq!(bytes.hex, "94EE0D0A");
        assert!(bytes.fields.is_none());
        assert_eq!(
            bytes.field_error.as_deref(),
            Some(Msg::NATIVE_API_TCP_PREVIEW_FIELDS.text())
        );
        for (config, mode, input, error) in [
            (
                config(Encoding::EucKr, Framing::Raw),
                "text",
                json!("뷁"),
                Msg::NATIVE_API_TCP_PREVIEW_ENCODING,
            ),
            (
                config(Encoding::Ascii, Framing::Fixed { width: 1 }),
                "hex",
                json!("FFEE"),
                Msg::NATIVE_API_TCP_PREVIEW_FRAMING,
            ),
            (
                config(Encoding::Utf8, Framing::Raw),
                "hex",
                json!("F"),
                Msg::NATIVE_API_TCP_PREVIEW_HEX,
            ),
        ] {
            assert_eq!(
                preview(config, None, mode, input).err().unwrap(),
                error.text()
            );
        }
    }

    #[test]
    fn long_wire_has_exact_counts_and_literal_template_text() {
        let value = "{{seq}}".repeat(1000);
        let result = preview(
            config(
                Encoding::Utf8,
                Framing::Length {
                    width: 4,
                    format: LengthFormat::Ascii,
                    includes_header: false,
                },
            ),
            None,
            "text",
            json!(value),
        )
        .unwrap();
        assert_eq!((result.payload_bytes, result.wire_bytes), (7000, 7004));
        assert!(result.truncated);
        assert_eq!(result.hex.len(), 2 * HEX_BYTES);
        assert!(result.hex.starts_with(&show_hex(b"7000{{seq}}")));
        assert!(result.fields.is_none() && result.field_error.is_none());
    }

    #[test]
    fn field_limit_counts_decoded_json_instead_of_padded_wire_size() {
        let fields: Layout =
            serde_json::from_value(json!([{"name":"data","width":FIELD_BYTES}])).unwrap();
        let info = |value: String| {
            preview(
                config(Encoding::Utf8, Framing::Raw),
                Some(&fields),
                "text",
                json!(value),
            )
            .unwrap()
        };
        let padded = info(String::from("B") + &" ".repeat(FIELD_BYTES - 1));
        assert_eq!(padded.fields, Some(json!({"data":"B"})));
        let escaped = info("\n".repeat(FIELD_BYTES / 2) + &" ".repeat(FIELD_BYTES / 2));
        assert_eq!(escaped.payload_bytes, FIELD_BYTES);
        assert!(escaped.fields.is_none() && escaped.truncated);
        assert_eq!(
            escaped.field_error.as_deref(),
            Some(Msg::NATIVE_API_TCP_PREVIEW_FIELD_LIMIT.text())
        );
    }
}
