use super::*;
use crate::{blocking::blocking, failure::disk};
use std::{fs, io::Read};

pub(super) const LIMIT: usize = 8 * 1024 * 1024;
#[derive(Serialize)]
pub struct DataFile {
    name: String,
    rows: Vec<Row>,
}

fn csv(input: &str) -> Result<Vec<Row>> {
    let mut chars = input.chars().peekable();
    let mut records = vec![];
    let mut record = vec![];
    let mut field = String::new();
    let mut quoted = false;
    let mut closed = false;
    while let Some(ch) = chars.next() {
        if quoted {
            if ch == '"' {
                if chars.next_if_eq(&'"').is_some() {
                    field.push('"');
                } else {
                    quoted = false;
                    closed = true;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        match ch {
            '"' if field.is_empty() && !closed => quoted = true,
            ',' => {
                record.push(std::mem::take(&mut field));
                closed = false;
                if record.len() > 256 {
                    return Err(INVALID.into());
                }
            }
            '\n' | '\r' => {
                if ch == '\r' {
                    chars.next_if_eq(&'\n');
                }
                // A blank line, such as the extra one a spreadsheet leaves at the end, is not a row.
                if record.is_empty() && field.is_empty() && !closed {
                    continue;
                }
                record.push(std::mem::take(&mut field));
                records.push(std::mem::take(&mut record));
                closed = false;
                if records.len() > MAX_CELLS + 1 {
                    return Err(INVALID.into());
                }
            }
            _ if closed || ch == '"' => return Err(INVALID.into()),
            c => field.push(c),
        }
    }
    if quoted {
        return Err(INVALID.into());
    }
    if !field.is_empty() || !record.is_empty() || closed {
        record.push(field);
        records.push(record);
    }
    let mut iter = records.into_iter();
    let header: Vec<String> = iter
        .next()
        .ok_or(INVALID)?
        .iter()
        .map(|name| name.trim().to_owned())
        .collect();
    if header.len() > 256 {
        return Err(INVALID.into());
    }
    let unique: std::collections::BTreeSet<_> = header.iter().collect();
    if unique.len() != header.len() {
        return Err(INVALID.into());
    }
    for n in &header {
        env::valid_key(n)?;
    }
    iter.map(|row| {
        if row.len() != header.len() {
            return Err(INVALID.into());
        }
        Ok(header.iter().cloned().zip(row).collect())
    })
    .collect()
}

/// A spreadsheet on Korean Windows saves CSV as CP949 unless told otherwise.
fn text(bytes: Vec<u8>) -> Result<String> {
    match String::from_utf8(bytes) {
        Ok(text) => Ok(text),
        Err(error) => encoding_rs::EUC_KR
            .decode_without_bom_handling_and_without_replacement(error.as_bytes())
            .map(|text| text.into_owned())
            .ok_or_else(|| INVALID.into()),
    }
}

fn json_rows(input: &str) -> Result<Vec<Row>> {
    let data: Vec<BTreeMap<String, Value>> = serde_json::from_str(input).map_err(|_| INVALID)?;
    if data.len() > MAX_CELLS {
        return Err(INVALID.into());
    }
    data.into_iter()
        .map(|r| {
            if r.len() > 256 {
                return Err(INVALID.into());
            }
            r.into_iter()
                .map(|(k, v)| {
                    env::valid_key(&k)?;
                    let s = match v {
                        Value::Null => String::new(),
                        Value::String(s) => s,
                        v => v.to_string(),
                    };
                    Ok((k, s))
                })
                .collect()
        })
        .collect()
}
#[tauri::command]
pub async fn api_runner_data(app: AppHandle) -> Result<Option<DataFile>> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title(Msg::NATIVE_API_RUNNER_DATA.text())
        .add_filter("CSV / JSON", &["csv", "json"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    blocking(app, move |_| {
        let m = fs::symlink_metadata(&path).map_err(disk)?;
        if files::is_link(&m) || !m.is_file() || m.len() > LIMIT as u64 {
            return Err(INVALID.into());
        }
        let mut bytes = Vec::new();
        fs::File::open(&path)
            .map_err(disk)?
            .take(LIMIT as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(disk)?;
        if bytes.len() > LIMIT {
            return Err(INVALID.into());
        }
        let s = text(bytes)?;
        let s = s.trim_start_matches('\u{feff}');
        let name = path
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or(INVALID)?
            .to_string();
        let rows = if name.to_ascii_lowercase().ends_with(".json") {
            json_rows(s)?
        } else {
            csv(s)?
        };
        if rows.is_empty() {
            return Err(INVALID.into());
        }
        Ok(Some(DataFile { name, rows }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_csv_quotes_newlines_and_trailing_empty_fields() {
        let rows = csv("a,b,c\r\n\"one,\"\"two\"\"\",\"line1\nline2\",\r\n").unwrap();
        assert_eq!(rows[0]["a"], "one,\"two\"");
        assert_eq!(rows[0]["b"], "line1\nline2");
        assert_eq!(rows[0]["c"], "");
        assert!(csv("a,a\n1,2\n").is_err());
        assert!(csv("a\n\"broken").is_err());
        assert_eq!(json_rows(r#"[{"a":1,"b":null}]"#).unwrap()[0]["a"], "1");
    }
    #[test]
    fn skips_blank_lines_trims_header_names_and_reads_cp949() {
        let rows = csv("id, name\r\n\r\n1,one\r\n\r\n2,\"\"\r\n\r\n").unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["name"], "one");
        assert_eq!(rows[1]["name"], "");
        assert_eq!(csv("a\n\"\"\n").unwrap().len(), 1);
        let (cp949, _, _) = encoding_rs::EUC_KR.encode("이름\n홍길동\n");
        assert_eq!(
            csv(&text(cp949.into_owned()).unwrap()).unwrap()[0]["이름"],
            "홍길동"
        );
        assert!(text(vec![0xff, 0xff]).is_err());
    }
}
