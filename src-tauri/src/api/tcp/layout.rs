use super::{
    INVALID, LIMIT, Result,
    codec::{Encoding, MAX_MESSAGE, hex, show_hex},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashSet;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub name: String,
    #[serde(default)]
    pub width: usize,
    #[serde(default)]
    pub kind: Kind,
    #[serde(default)]
    pub default: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub count_field: String,
    #[serde(default)]
    pub fields: Vec<Field>,
}
#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    #[default]
    Text,
    Number,
    Signed,
    Binary,
    Total,
    Group,
}
pub type Layout = Vec<Field>;

pub fn validate(fields: &Layout, depth: usize, budget: &mut usize) -> Result<()> {
    if fields.is_empty() || depth > 8 {
        return Err(INVALID.into());
    }
    let mut names = HashSet::new();
    let mut numeric = HashSet::new();
    for field in fields {
        *budget = budget.checked_sub(1).ok_or(LIMIT)?;
        let group = field.kind == Kind::Group;
        if field.name.is_empty()
            || field.name.len() > 128
            || !names.insert(&field.name)
            || !group && (!(1..=MAX_MESSAGE).contains(&field.width) || !field.fields.is_empty())
            || group && !numeric.contains(&field.count_field)
        {
            return Err(INVALID.into());
        }
        if crate::api::request::sensitive_name(&field.name)
            && !field.default.is_empty()
            && !crate::api::vars::template_only(&field.default)
        {
            return Err(crate::ui_text::MessageKey::NATIVE_API_REQUEST_SECRET.into());
        }
        if field.kind == Kind::Number {
            numeric.insert(&field.name);
        }
        if group {
            validate(&field.fields, depth + 1, budget)?
        }
    }
    Ok(())
}
fn count(value: &Value) -> Result<usize> {
    let n = match value {
        Value::String(s) => s
            .trim_start_matches('0')
            .parse()
            .or_else(|_| {
                if !s.is_empty() && s.bytes().all(|b| b == b'0') {
                    Ok(0)
                } else {
                    Err(())
                }
            })
            .ok(),
        _ => value.as_u64().and_then(|n| usize::try_from(n).ok()),
    }
    .ok_or(INVALID)?;
    if n > 4096 {
        return Err(LIMIT.into());
    }
    Ok(n)
}
fn padded(text: &str, width: usize, signed: bool) -> Result<Vec<u8>> {
    let (sign, digits) = if signed {
        let stripped = text.strip_prefix(['+', '-']).unwrap_or(text);
        (if text.starts_with('-') { "-" } else { "+" }, stripped)
    } else {
        ("", text)
    };
    if digits.is_empty()
        || !digits.bytes().all(|b| b.is_ascii_digit())
        || sign.len() + digits.len() > width
    {
        return Err(INVALID.into());
    }
    let mut value = Vec::with_capacity(width);
    value.extend(sign.as_bytes());
    value.resize(width - digits.len(), b'0');
    value.extend(digits.as_bytes());
    Ok(value)
}
pub fn encode(layout: &Layout, values: &Value, encoding: Encoding) -> Result<Vec<u8>> {
    validate(layout, 0, &mut 512)?;
    let mut out = Vec::new();
    let mut lengths = Vec::new();
    let mut budget = 65_536;
    emit(
        layout,
        values,
        encoding,
        &mut out,
        &mut lengths,
        &mut budget,
    )?;
    for (pos, width) in lengths {
        let total = padded(&out.len().to_string(), width, false)?;
        out[pos..pos + width].copy_from_slice(&total);
    }
    Ok(out)
}
fn emit(
    fields: &Layout,
    values: &Value,
    enc: Encoding,
    out: &mut Vec<u8>,
    lengths: &mut Vec<(usize, usize)>,
    budget: &mut usize,
) -> Result<()> {
    let obj = values.as_object().ok_or(INVALID)?;
    for f in fields {
        *budget = budget.checked_sub(1).ok_or(LIMIT)?;
        if f.kind == Kind::Group {
            let n = count(obj.get(&f.count_field).ok_or(INVALID)?)?;
            let rows = obj.get(&f.name).and_then(Value::as_array).ok_or(INVALID)?;
            if rows.len() != n {
                return Err(INVALID.into());
            }
            for row in rows {
                emit(&f.fields, row, enc, out, lengths, budget)?
            }
            continue;
        }
        if out.len() + f.width > MAX_MESSAGE {
            return Err(LIMIT.into());
        }
        let value = obj
            .get(&f.name)
            .map(|v| v.as_str().ok_or(INVALID))
            .transpose()?
            .unwrap_or(&f.default);
        let bytes = match f.kind {
            Kind::Total => {
                lengths.push((out.len(), f.width));
                vec![b'0'; f.width]
            }
            Kind::Text => {
                let mut b = enc.encode(value)?;
                if b.len() > f.width {
                    return Err(INVALID.into());
                }
                b.resize(f.width, b' ');
                b
            }
            Kind::Number | Kind::Signed => padded(value, f.width, f.kind == Kind::Signed)?,
            Kind::Binary => {
                let b = hex(value)?;
                if b.len() != f.width {
                    return Err(INVALID.into());
                }
                b
            }
            Kind::Group => unreachable!(),
        };
        out.extend(bytes);
    }
    Ok(())
}
pub fn decode(layout: &Layout, bytes: &[u8], encoding: Encoding) -> Result<Value> {
    validate(layout, 0, &mut 512)?;
    let mut data = bytes;
    let obj = read(layout, &mut data, bytes.len(), encoding, &mut 65_536)?;
    if !data.is_empty() {
        return Err(INVALID.into());
    }
    Ok(obj)
}
fn read(
    fields: &Layout,
    data: &mut &[u8],
    total: usize,
    enc: Encoding,
    budget: &mut usize,
) -> Result<Value> {
    let mut obj = Map::new();
    for f in fields {
        *budget = budget.checked_sub(1).ok_or(LIMIT)?;
        let value = if f.kind == Kind::Group {
            let n = count(obj.get(&f.count_field).ok_or(INVALID)?)?;
            let mut rows = Vec::new();
            for _ in 0..n {
                rows.push(read(&f.fields, data, total, enc, budget)?);
            }
            Value::Array(rows)
        } else {
            let (part, rest) = data.split_at_checked(f.width).ok_or(INVALID)?;
            *data = rest;
            let text = match f.kind {
                Kind::Text => enc.decode(part)?.trim_end_matches(' ').into(),
                Kind::Binary => show_hex(part),
                Kind::Number | Kind::Signed | Kind::Total => {
                    let raw = std::str::from_utf8(part).map_err(|_| INVALID)?;
                    let valid = if f.kind == Kind::Signed {
                        raw.strip_prefix(['-', '+']).ok_or(INVALID)?
                    } else {
                        raw
                    };
                    if valid.is_empty()
                        || !valid.bytes().all(|b| b.is_ascii_digit())
                        || f.kind == Kind::Total && valid.parse().ok() != Some(total)
                    {
                        return Err(INVALID.into());
                    }
                    raw.into()
                }
                Kind::Group => unreachable!(),
            };
            Value::String(text)
        };
        obj.insert(f.name.clone(), value);
    }
    Ok(Value::Object(obj))
}

pub fn defaults(layout: &Layout, value: &mut Value) -> Result<()> {
    let fields = value.as_object_mut().ok_or(INVALID)?;
    for f in layout {
        if f.kind == Kind::Group {
            if let Some(rows) = fields.get_mut(&f.name).and_then(Value::as_array_mut) {
                for row in rows {
                    defaults(&f.fields, row)?
                }
            }
        } else {
            fields
                .entry(&f.name)
                .or_insert_with(|| Value::String(f.default.clone()));
        }
    }
    Ok(())
}
