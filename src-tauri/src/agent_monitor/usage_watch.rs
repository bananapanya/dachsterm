//! The usage numbers alone, for the limit alerts while the monitor is closed (AW.8): this PC's and
//! its running WSL distributions' newest status line copies, and the last usage record of their
//! newest Codex rollouts. No session is listed and no transcript read; servers count only while the
//! monitor reads them itself.
use super::{AgentMonitors, now_ms, sources::Source};
use crate::storage::Result;
use agent_monitor::{CodexUsageView, Snapshot, UsageView, usage};
use serde::Serialize;
use tauri::State;

/// Claude Code's and Codex's limits, apart as the monitor's reading has them.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountUsage {
    pub usage: UsageView,
    pub codex_usage: CodexUsageView,
}

#[tauri::command]
pub async fn agent_monitor_usage(monitors: State<'_, AgentMonitors>) -> Result<AccountUsage> {
    let mut found = vec![local().await];
    // WSL that cannot be listed adds nothing; this PC's numbers still count.
    for name in monitors.wsl.running().await.unwrap_or_default() {
        found.push(over_sh(Source::Wsl(name)).await);
    }
    Ok(account_usage(now_ms(), &found))
}

/// The monitor's own rule: the newest numbers of any machine, and none for a window already reset.
fn account_usage(now: i64, found: &[usage::Reading]) -> AccountUsage {
    let claude: Vec<_> = found.iter().filter_map(|r| r.claude.clone()).collect();
    let codex: Vec<_> = found.iter().filter_map(|r| r.codex).collect();
    let snapshot = Snapshot::build(now, Vec::new(), Vec::new(), &claude).with_codex(&codex);
    AccountUsage {
        usage: snapshot.usage,
        codex_usage: snapshot.codex_usage,
    }
}

/// A machine that cannot be read this time gives nothing: the next reading tries again.
async fn over_sh(source: Source) -> usage::Reading {
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let Ok(output) = source.run_on_input(usage::usage_script(&nonce)).await else {
        return usage::Reading::default();
    };
    usage::parse_usage(&output, &nonce).unwrap_or_default()
}

#[cfg(windows)]
async fn local() -> usage::Reading {
    tauri::async_runtime::spawn_blocking(|| usage::Reading {
        claude: super::claude_dir()
            .ok()
            .and_then(|dir| usage::local_usage(&dir)),
        codex: super::codex_dir()
            .ok()
            .and_then(|dir| usage::local_codex(&dir, now_ms())),
    })
    .await
    .unwrap_or_default()
}

#[cfg(not(windows))]
async fn local() -> usage::Reading {
    over_sh(Source::Local).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_monitor::{CodexLimits, CodexWindow, LastUsage, LimitWindow};

    fn last(at: i64, percent: f64, resets_at: i64) -> usage::Reading {
        let claude = LastUsage {
            session: format!("s{at}"),
            at,
            five_hour: Some(LimitWindow {
                used_percentage: percent,
                resets_at: Some(resets_at),
            }),
            seven_day: None,
        };
        usage::Reading {
            claude: Some(claude),
            codex: None,
        }
    }

    fn codex(at: i64, percent: f64, resets_at: i64) -> usage::Reading {
        let window = CodexWindow {
            used_percentage: percent,
            window_minutes: Some(300),
            resets_at: Some(resets_at),
        };
        usage::Reading {
            claude: None,
            codex: Some(CodexLimits {
                at,
                primary: Some(window),
                secondary: None,
            }),
        }
    }

    #[test]
    fn the_newest_machine_speaks_for_the_account_until_its_window_resets() {
        let found = [last(100, 40.0, 5_000), last(200, 92.0, 5_000)];
        let usage = account_usage(1_000, &found).usage;
        assert_eq!(usage.five_hour.unwrap().used_percentage, 92.0);
        assert_eq!(usage.as_of, Some(200));
        assert_eq!(account_usage(6_000, &found).usage.five_hour, None);
        assert_eq!(account_usage(1_000, &[]).usage.five_hour, None);
    }

    #[test]
    fn codex_limits_are_read_apart_from_claude_codes() {
        let found = [
            last(100, 40.0, 5_000),
            codex(150, 95.0, 4_000),
            codex(120, 10.0, 4_000),
        ];
        let read = account_usage(1_000, &found);
        assert_eq!(read.usage.five_hour.unwrap().used_percentage, 40.0);
        let primary = read.codex_usage.primary.unwrap();
        assert_eq!(primary.used_percentage, 95.0);
        assert_eq!(read.codex_usage.as_of, Some(150));
        assert_eq!(account_usage(4_500, &found).codex_usage.primary, None);
        let json = serde_json::to_value(&read).unwrap();
        assert_eq!(json["codexUsage"]["primary"]["windowMinutes"], 300);
        assert!(json["usage"].is_object());
    }
}
