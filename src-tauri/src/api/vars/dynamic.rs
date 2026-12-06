use super::SYNTAX;
use crate::storage::Result;
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use jiff::{Span, Zoned, tz::TimeZone};
use sha2::{Digest, Sha256};

/// Split first, then resolve each argument. A space or quote in a variable value stays data.
pub(in crate::api) fn words(expr: &str) -> Result<Vec<String>> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut started = false;
    let mut quote = None;
    let mut at = 0;
    while at < expr.len() {
        let c = expr[at..].chars().next().ok_or(SYNTAX)?;
        if expr[at..].starts_with("{{") {
            let (_, end) = super::token(expr, at)?.ok_or(SYNTAX)?;
            word.push_str(&expr[at..end]);
            at = end;
            started = true;
            continue;
        }
        at += c.len_utf8();
        if quote == Some(c) {
            quote = None;
        } else if quote.is_none() && matches!(c, '\'' | '"') {
            quote = Some(c);
            started = true;
        } else if c == '\\' && quote.is_some() && expr[at..].starts_with(['\'', '"', '\\']) {
            let next = expr[at..].chars().next().ok_or(SYNTAX)?;
            word.push(next);
            at += next.len_utf8();
        } else if quote.is_none() && c.is_whitespace() {
            if started {
                words.push(std::mem::take(&mut word));
                started = false;
            }
        } else {
            word.push(c);
            started = true;
        }
    }
    if quote.is_some() {
        return Err(SYNTAX.into());
    }
    if started {
        words.push(word);
    }
    Ok(words)
}

fn adjusted(now: &Zoned, options: &[&str]) -> Result<Zoned> {
    let mut time = now.clone();
    let mut span = None;
    let mut zone = false;
    for &opt in options {
        if let Some(name) = opt.strip_prefix("tz=") {
            if zone {
                return Err(SYNTAX.into());
            }
            zone = true;
            time = time.with_time_zone(TimeZone::get(name).map_err(|_| SYNTAX)?);
        } else {
            if span.is_some() || !opt.starts_with(['+', '-']) || !opt.is_ascii() || opt.len() < 3 {
                return Err(SYNTAX.into());
            }
            let (amount, unit) = opt.split_at(opt.len() - 1);
            let n = amount.parse::<i64>().map_err(|_| SYNTAX)?;
            let delta = Span::new();
            span = Some(
                match unit {
                    "s" => delta.try_seconds(n),
                    "m" => delta.try_minutes(n),
                    "h" => delta.try_hours(n),
                    "d" => delta.try_days(n),
                    "M" => delta.try_months(n),
                    "y" => delta.try_years(n),
                    _ => return Err(SYNTAX.into()),
                }
                .map_err(|_| SYNTAX)?,
            );
        }
    }
    match span {
        Some(delta) => time.checked_add(delta).map_err(|_| SYNTAX.into()),
        None => Ok(time),
    }
}
fn format_time(now: &Zoned, mut fmt: &str) -> Result<String> {
    if fmt.len() > 256 {
        return Err(SYNTAX.into());
    }
    let mut out = String::new();
    let fields = [
        ("yyyy", format!("{:04}", now.year())),
        ("MM", format!("{:02}", now.month())),
        ("dd", format!("{:02}", now.day())),
        ("HH", format!("{:02}", now.hour())),
        ("mm", format!("{:02}", now.minute())),
        ("ss", format!("{:02}", now.second())),
        ("SSS", format!("{:03}", now.millisecond())),
    ];
    while !fmt.is_empty() {
        if let Some((key, val)) = fields.iter().find(|(key, _)| fmt.starts_with(key)) {
            out.push_str(val);
            fmt = &fmt[key.len()..];
        } else {
            let c = fmt.chars().next().ok_or(SYNTAX)?;
            out.push(c);
            fmt = &fmt[c.len_utf8()..];
        }
    }
    Ok(out)
}
fn size(raw: &str, limit: usize) -> Result<usize> {
    raw.parse::<usize>()
        .ok()
        .filter(|n| (1..=limit).contains(n))
        .ok_or_else(|| SYNTAX.into())
}
pub(in crate::api) fn value(
    name: &str,
    args: &[&str],
    now: &Zoned,
    sequence: impl FnOnce(&str) -> Result<u64>,
) -> Result<String> {
    let value = match (name, args) {
        ("$uuid", []) => uuid::Uuid::new_v4().to_string(),
        ("$timestamp", []) => now.timestamp().as_second().to_string(),
        ("$timestampMs", []) => now.timestamp().as_millisecond().to_string(),
        ("$isoTimestamp", []) => now.timestamp().to_string(),
        ("$now", [fmt, options @ ..]) => format_time(&adjusted(now, options)?, fmt)?,
        ("$seq", [width, rest @ ..]) => {
            let width = size(width, 32)?;
            let key = match rest {
                [] => "",
                [arg] => arg.strip_prefix("key=").ok_or(SYNTAX)?,
                _ => return Err(SYNTAX.into()),
            };
            if key.len() > 128 || key.chars().any(char::is_control) {
                return Err(SYNTAX.into());
            }
            format!("{:0width$}", sequence(key)?)
        }
        ("$randomInt", [lo, hi]) => {
            let lo = lo.parse::<i64>().map_err(|_| SYNTAX)?;
            let hi = hi.parse::<i64>().map_err(|_| SYNTAX)?;
            if lo > hi {
                return Err(SYNTAX.into());
            }
            rand::random_range(lo..=hi).to_string()
        }
        ("$randomHex" | "$randomString", [n]) => {
            let n = size(n, 65536)?;
            let chars: &[u8] = if name == "$randomHex" {
                b"0123456789abcdef"
            } else {
                b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
            };
            (0..n)
                .map(|_| chars[rand::random_range(0..chars.len())] as char)
                .collect()
        }
        ("$randomPick", [_, ..]) => args[rand::random_range(0..args.len())].into(),
        ("$base64", [s]) => STANDARD.encode(s.as_bytes()),
        ("$sha256", [s]) => format!("{:x}", Sha256::digest(s.as_bytes())),
        ("$hmacSha256", [key, s]) => {
            let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).map_err(|_| SYNTAX)?;
            mac.update(s.as_bytes());
            format!("{:x}", mac.finalize().into_bytes())
        }
        _ => return Err(SYNTAX.into()),
    };
    Ok(value)
}
