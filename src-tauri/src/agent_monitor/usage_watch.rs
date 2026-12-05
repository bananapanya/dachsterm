//! The usage numbers alone, for the limit alerts while the monitor is closed (AW.8): this PC's and
//! its running WSL distributions' newest status line copies. No session is listed and no transcript
//! read; servers count only while the monitor reads them itself.
use super::{AgentMonitors, now_ms, sources::Source};
use crate::storage::Result;
use agent_monitor::{LastUsage, Snapshot, UsageView, usage};
use tauri::State;

#[tauri::command]
pub async fn agent_monitor_usage(monitors: State<'_, AgentMonitors>) -> Result<UsageView> {
    let mut found = Vec::new();
    found.extend(local().await);
    // WSL that cannot be listed adds nothing; this PC's numbers still count.
    for name in monitors.wsl.running().await.unwrap_or_default() {
        found.extend(over_sh(Source::Wsl(name)).await);
    }
    Ok(account_usage(now_ms(), &found))
}

/// The monitor's own rule: the newest numbers of any machine, and none for a window already reset.
fn account_usage(now: i64, found: &[LastUsage]) -> UsageView {
    Snapshot::build(now, Vec::new(), Vec::new(), found).usage
}

/// A machine that cannot be read this time gives nothing: the next reading tries again.
async fn over_sh(source: Source) -> Option<LastUsage> {
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let output = source
        .run_on_input(usage::usage_script(&nonce))
        .await
        .ok()?;
    usage::parse_usage(&output, &nonce).ok().flatten()
}

#[cfg(windows)]
async fn local() -> Option<LastUsage> {
    tauri::async_runtime::spawn_blocking(|| usage::local_usage(&super::claude_dir().ok()?))
        .await
        .ok()
        .flatten()
}

#[cfg(not(windows))]
async fn local() -> Option<LastUsage> {
    over_sh(Source::Local).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_monitor::LimitWindow;

    fn last(at: i64, percent: f64, resets_at: i64) -> LastUsage {
        LastUsage {
            session: format!("s{at}"),
            at,
            five_hour: Some(LimitWindow {
                used_percentage: percent,
                resets_at: Some(resets_at),
            }),
            seven_day: None,
        }
    }

    #[test]
    fn the_newest_machine_speaks_for_the_account_until_its_window_resets() {
        let found = [last(100, 40.0, 5_000), last(200, 92.0, 5_000)];
        let usage = account_usage(1_000, &found);
        assert_eq!(usage.five_hour.unwrap().used_percentage, 92.0);
        assert_eq!(usage.as_of, Some(200));
        assert_eq!(account_usage(6_000, &found).five_hour, None);
        assert_eq!(account_usage(1_000, &[]).five_hour, None);
    }
}
