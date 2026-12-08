// AW.8 in the real app: the light reading of the account's limits (`agent_monitor_usage`), taken
// once a minute while the agent monitor is closed, finds the five-hour use crossing 90% in a
// status line copy of a made-up Claude Code folder, and the activity list gains the alert. Run by
// `test-local-native.mjs --limit-alert-only` (`npm run test:limit-alert`), which starts the app with
// that folder as CLAUDE_CONFIG_DIR and an empty CODEX_HOME.
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mac, shellRow } from './lib/local-shell.mjs';
import { closeTerminalSettings, openTerminalSettings } from './native-workspace.mjs';

/** Writes the status line copy Claude Code's status line script leaves, at `percent` used. */
export function writeLimitCopy(claude, percent) {
  const folder = path.join(claude, 'agent-monitor');
  mkdirSync(folder, { recursive: true });
  // One window for the whole check: a later reset would read as a new window.
  writeLimitCopy.resets ??= Math.floor(Date.now() / 1000) + 2 * 3600;
  writeLimitCopy.session ??= randomUUID();
  writeFileSync(
    path.join(folder, `${writeLimitCopy.session}.json`),
    JSON.stringify({
      session_id: writeLimitCopy.session,
      rate_limits: {
        five_hour: { used_percentage: percent, resets_at: writeLimitCopy.resets },
        seven_day: { used_percentage: 10, resets_at: writeLimitCopy.resets + 86400 },
      },
    }),
  );
}

/** The app was started with the copy at under 90%; it now crosses, and the alert follows. */
export async function checkLimitAlert(page, claude) {
  const reading = () =>
    page.evaluate(() => window.__TAURI_INTERNALS__.invoke('agent_monitor_usage'));
  await expect
    .poll(async () => (await reading()).usage.fiveHour?.usedPercentage, { timeout: 15_000 })
    .toBe(50);
  // The activity list is in the status bar, which a tab brings.
  await shellRow(page).click();
  // The test window is never the active one on a Mac, so the made-up alert would also go to the
  // person's own notifications.
  if (mac) {
    const settings = await openTerminalSettings(page);
    await settings.getByLabel(/전송·터널 결과를 OS 알림으로 표시$/).uncheck();
    await closeTerminalSettings(page);
  }
  // The first reading at start is taken as it stands; the alert is for the next one.
  writeLimitCopy(claude, 92);
  expect((await reading()).usage.fiveHour.usedPercentage).toBe(92);
  // The activity button shows only while something is unread.
  const toggle = page.locator('.activity-toggle');
  await expect(toggle).toBeVisible({ timeout: 90_000 });
  await toggle.click();
  const list = page.locator('.activity-popover');
  await expect(list).toContainText('Claude Code 5시간 사용 한도 90% 넘음');
  await expect(list).toContainText('92% 사용');
  await page.keyboard.press('Escape');
  console.log('PASS the light reading finds 90% crossed and the activity list has the alert');
}
