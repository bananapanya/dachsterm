use super::{INVALID, LIMIT, Result};
use serde::{Deserialize, Serialize};

pub const MAX_MESSAGE: usize = 1024 * 1024;

#[derive(Copy, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Encoding {
    #[default]
    Utf8,
    Ascii,
    EucKr,
    Cp949,
}

impl Encoding {
    pub(super) fn payload(
        self,
        layout: Option<&super::layout::Layout>,
        mode: &str,
        value: &serde_json::Value,
    ) -> Result<Vec<u8>> {
        match mode {
            "hex" => hex(value.as_str().ok_or(INVALID)?),
            "text" => self.encode(value.as_str().ok_or(INVALID)?),
            "layout" => super::layout::encode(layout.ok_or(INVALID)?, value, self),
            _ => Err(INVALID.into()),
        }
    }

    pub fn encode(self, text: &str) -> Result<Vec<u8>> {
        if text.len() > MAX_MESSAGE * 3 {
            return Err(LIMIT.into());
        }
        let bytes = match self {
            Self::Utf8 => text.as_bytes().to_vec(),
            Self::Ascii if text.is_ascii() => text.as_bytes().to_vec(),
            Self::Ascii => return Err(INVALID.into()),
            Self::EucKr | Self::Cp949 => {
                let (bytes, _, errors) = encoding_rs::EUC_KR.encode(text);
                if errors || matches!(self, Self::EucKr) && !euc(&bytes) {
                    return Err(INVALID.into());
                }
                bytes.into_owned()
            }
        };
        if bytes.len() > MAX_MESSAGE {
            return Err(LIMIT.into());
        }
        Ok(bytes)
    }
    pub fn decode(self, bytes: &[u8]) -> Result<String> {
        match self {
            Self::Utf8 => std::str::from_utf8(bytes)
                .map(str::to_owned)
                .map_err(|_| INVALID.into()),
            Self::Ascii if bytes.is_ascii() => Ok(String::from_utf8_lossy(bytes).into_owned()),
            Self::Ascii => Err(INVALID.into()),
            Self::EucKr if !euc(bytes) => Err(INVALID.into()),
            _ => encoding_rs::EUC_KR
                .decode_without_bom_handling_and_without_replacement(bytes)
                .map(|s| s.into_owned())
                .ok_or_else(|| INVALID.into()),
        }
    }
}
fn euc(mut bytes: &[u8]) -> bool {
    while let [first, tail @ ..] = bytes {
        if first.is_ascii() {
            bytes = tail;
            continue;
        }
        if !(0xa1..=0xfe).contains(first) || tail.first().is_none_or(|b| !(0xa1..=0xfe).contains(b))
        {
            return false;
        }
        bytes = &tail[1..];
    }
    true
}
pub fn hex(text: &str) -> Result<Vec<u8>> {
    if text.len() > MAX_MESSAGE * 4 {
        return Err(LIMIT.into());
    }
    let mut out = Vec::new();
    let mut hi = None;
    for b in text.bytes().filter(|b| !b.is_ascii_whitespace()) {
        let digit = (b as char).to_digit(16).ok_or(INVALID)? as u8;
        if let Some(first) = hi.take() {
            out.push(first * 16 + digit)
        } else {
            hi = Some(digit)
        }
    }
    if hi.is_some() || out.len() > MAX_MESSAGE {
        return Err(INVALID.into());
    }
    Ok(out)
}
pub fn show_hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789ABCDEF";
    let mut result = String::with_capacity(2 * bytes.len());
    for b in bytes {
        result.push(DIGITS[(b >> 4) as usize] as char);
        result.push(DIGITS[(b & 15) as usize] as char);
    }
    result
}

#[derive(Clone, Deserialize, Serialize, Default)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Framing {
    #[default]
    Raw,
    Delimiter {
        hex: String,
    },
    Fixed {
        width: usize,
    },
    Length {
        width: usize,
        format: LengthFormat,
        #[serde(default)]
        includes_header: bool,
    },
}
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LengthFormat {
    Be,
    Le,
    Ascii,
}
pub enum Boundary {
    Raw,
    Delimiter(Vec<u8>),
    Fixed(usize),
    Length(usize, LengthFormat, bool),
}
impl Framing {
    pub fn compile(&self) -> Result<Boundary> {
        Ok(match self {
            Self::Raw => Boundary::Raw,
            Self::Delimiter { hex: s } => {
                let b = hex(s)?;
                if b.is_empty() || b.len() > 64 {
                    return Err(INVALID.into());
                }
                Boundary::Delimiter(b)
            }
            Self::Fixed { width } if (1..=MAX_MESSAGE).contains(width) => Boundary::Fixed(*width),
            Self::Length {
                width,
                format,
                includes_header,
            } if matches!(format, LengthFormat::Ascii) && (1..=9).contains(width)
                || matches!(width, 2 | 4) =>
            {
                Boundary::Length(*width, *format, *includes_header)
            }
            _ => return Err(INVALID.into()),
        })
    }
}
impl Boundary {
    pub fn wrap(&self, mut payload: Vec<u8>) -> Result<Vec<u8>> {
        if payload.len() > MAX_MESSAGE {
            return Err(LIMIT.into());
        }
        match self {
            Self::Raw => (),
            Self::Delimiter(d) => {
                if payload.windows(d.len()).any(|part| part == d) {
                    return Err(INVALID.into());
                }
                payload.extend(d);
            }
            Self::Fixed(n) if payload.len() != *n => return Err(INVALID.into()),
            Self::Fixed(_) => (),
            Self::Length(n, format, include) => {
                let len = payload.len() + usize::from(*include) * n;
                let mut frame = match format {
                    LengthFormat::Ascii => format!("{len:0n$}").into_bytes(),
                    _ if *n == 2 && len > u16::MAX as usize => return Err(LIMIT.into()),
                    LengthFormat::Be => (len as u32).to_be_bytes()[4 - n..].to_vec(),
                    LengthFormat::Le => (len as u32).to_le_bytes()[..*n].to_vec(),
                };
                if frame.len() != *n {
                    return Err(LIMIT.into());
                }
                frame.append(&mut payload);
                return Ok(frame);
            }
        }
        Ok(payload)
    }
}
pub struct Framer {
    boundary: Boundary,
    buffer: Vec<u8>,
    offset: usize,
}
impl Framer {
    pub fn new(boundary: Boundary) -> Self {
        Self {
            boundary,
            buffer: Vec::new(),
            offset: 0,
        }
    }
    pub fn complete(&self) -> bool {
        self.buffer.is_empty()
    }
    pub fn push(
        &mut self,
        input: &[u8],
        mut accept: impl FnMut(&[u8]) -> Result<()>,
    ) -> Result<()> {
        self.buffer.extend(input);
        let mut used = 0;
        while used < self.buffer.len() {
            let data = &self.buffer[used..];
            let (prefix, length, suffix) = match &self.boundary {
                Boundary::Raw => (0, data.len(), 0),
                Boundary::Fixed(n) => (0, *n, 0),
                Boundary::Delimiter(d) => {
                    let Some(index) = data[self.offset..].windows(d.len()).position(|v| v == d)
                    else {
                        self.offset = data.len().saturating_sub(d.len() - 1);
                        break;
                    };
                    (0, self.offset + index, d.len())
                }
                Boundary::Length(n, format, includes) => {
                    if data.len() < *n {
                        break;
                    }
                    let value = match format {
                        LengthFormat::Be => data[..*n]
                            .iter()
                            .fold(0usize, |v, b| (v << 8) + usize::from(*b)),
                        LengthFormat::Le => data[..*n]
                            .iter()
                            .rev()
                            .fold(0usize, |v, b| (v << 8) + usize::from(*b)),
                        LengthFormat::Ascii if data[..*n].iter().all(u8::is_ascii_digit) => data
                            [..*n]
                            .iter()
                            .fold(0usize, |v, b| v * 10 + usize::from(*b - b'0')),
                        LengthFormat::Ascii => return Err(INVALID.into()),
                    };
                    (
                        *n,
                        value
                            .checked_sub(usize::from(*includes) * n)
                            .ok_or(INVALID)?,
                        0,
                    )
                }
            };
            if length > MAX_MESSAGE {
                return Err(LIMIT.into());
            }
            let end = prefix + length;
            if data.len() < end + suffix {
                break;
            }
            accept(&data[prefix..end])?;
            used += end + suffix;
            self.offset = 0;
        }
        self.buffer.drain(..used);
        if self.buffer.len() > MAX_MESSAGE + 64 {
            return Err(LIMIT.into());
        }
        Ok(())
    }
}
