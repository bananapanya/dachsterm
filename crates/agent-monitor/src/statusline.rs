//! The JSON Claude Code hands a status line command, saved by the user's script as
//! `~/.claude/agent-monitor/<session_id>.json`. The only source of real usage percentages and of
//! the context window size.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitWindow {
    pub used_percentage: f64,
    /// Milliseconds since the epoch.
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Statusline {
    pub five_hour: Option<LimitWindow>,
    pub seven_day: Option<LimitWindow>,
    pub context_window: Option<u64>,
    pub context_percent: Option<f64>,
    pub cost_usd: Option<f64>,
}

#[derive(Deserialize)]
struct Raw {
    rate_limits: Option<RawLimits>,
    context_window: Option<RawContext>,
    cost: Option<RawCost>,
}

#[derive(Deserialize)]
struct RawLimits {
    five_hour: Option<RawWindow>,
    seven_day: Option<RawWindow>,
}

#[derive(Deserialize)]
struct RawWindow {
    used_percentage: Option<f64>,
    resets_at: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct RawContext {
    context_window_size: Option<u64>,
    used_percentage: Option<f64>,
}

#[derive(Deserialize)]
struct RawCost {
    total_cost_usd: Option<f64>,
}

pub fn parse(bytes: &[u8]) -> Result<Statusline, String> {
    let raw: Raw = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
    let window = |w: Option<RawWindow>| {
        let w = w?;
        Some(LimitWindow {
            used_percentage: w.used_percentage?.clamp(0.0, 100.0),
            resets_at: w.resets_at.as_ref().and_then(reset_ms),
        })
    };
    let (five_hour, seven_day) = raw
        .rate_limits
        .map(|l| (window(l.five_hour), window(l.seven_day)))
        .unwrap_or_default();
    Ok(Statusline {
        five_hour,
        seven_day,
        context_window: raw
            .context_window
            .as_ref()
            .and_then(|c| c.context_window_size)
            .filter(|&n| n > 0),
        context_percent: raw.context_window.and_then(|c| c.used_percentage),
        cost_usd: raw.cost.and_then(|c| c.total_cost_usd),
    })
}

/// Seconds since the epoch as a number, or an RFC 3339 text.
fn reset_ms(value: &serde_json::Value) -> Option<i64> {
    match value {
        serde_json::Value::Number(n) => n
            .as_i64()
            .map(|s| if s > 100_000_000_000 { s } else { s * 1000 }),
        serde_json::Value::String(s) => crate::lines::parse_timestamp(s),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_limits_and_context() {
        let line = parse(
            br#"{"session_id":"s","rate_limits":{"five_hour":{"used_percentage":58.2,"resets_at":1796229000},"seven_day":{"used_percentage":34,"resets_at":"2026-12-03T12:34:56.789Z"}},"context_window":{"context_window_size":1000000,"used_percentage":12.5},"cost":{"total_cost_usd":1.5}}"#,
        )
        .unwrap();
        assert_eq!(
            line.five_hour,
            Some(LimitWindow {
                used_percentage: 58.2,
                resets_at: Some(1_796_229_000_000)
            })
        );
        assert_eq!(line.seven_day.unwrap().resets_at, Some(1_796_301_296_789));
        assert_eq!(line.context_window, Some(1_000_000));
        assert_eq!(line.cost_usd, Some(1.5));
    }

    #[test]
    fn missing_windows_stay_missing() {
        let line = parse(br#"{"session_id":"s","rate_limits":null}"#).unwrap();
        assert_eq!(line, Statusline::default());
        assert!(parse(b"{").is_err());
    }
}
