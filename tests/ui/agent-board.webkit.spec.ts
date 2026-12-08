import { expect, test } from '@playwright/test';
import type { AgentRow } from '../../src/app/agentRows';
import type {} from './fixtures/agent-board';

// WebKit, the app's macOS view, gives a pressed button no focus. playwright.config.ts runs this
// file in WebKit, on macOS only.

test('Escape closes the list its button opened in WebKit', async ({ page }) => {
  const rows: AgentRow[] = [
    { key: 'tab:a', name: '배포 서버', state: 'blocked', since: 0, git: '', detail: '입력 대기' },
  ];
  await page.addInitScript((value) => (window.__agentRows = value), rows);
  await page.goto('/tests/ui/fixtures/agent-board.html');
  const toggle = page.locator('.status-bar .agent-board-toggle');
  await toggle.click();
  await expect(page.getByRole('region', { name: '에이전트 현황' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: '에이전트 현황' })).toHaveCount(0);
  await expect(toggle).toBeFocused();
});
