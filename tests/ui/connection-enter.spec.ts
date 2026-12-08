import { expect, test } from '@playwright/test';
import { enterAsksForTheSecret } from './connectionEnter';
import type {} from './fixtures/connection-enter';

test('Enter on a session asks for its secret and waits for it', enterAsksForTheSecret);

test('Space on a saved connection opens its authentication dialog', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/connection-enter.html');
  await page.getByRole('button', { name: /키 세션/ }).press('Space');
  await expect(page.getByRole('dialog', { name: '키 세션 인증' })).toBeVisible();
  expect(await page.evaluate(() => window.__connectionEnter.connects)).toEqual([]);
});

test('a double-click on a shell of this computer opens one tab', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/connection-enter.html');
  const shell = page.getByRole('button', { name: 'zsh', exact: true });
  await shell.dblclick();
  expect(await page.evaluate(() => window.__connectionEnter.shells)).toEqual(['zsh']);
  await shell.press('Enter');
  expect(await page.evaluate(() => window.__connectionEnter.shells)).toEqual(['zsh', 'zsh']);
});

test('a session offers a port check of its host only where something receives it', async ({
  page,
}) => {
  const row = page.getByRole('button', { name: /키 세션/ });
  const item = page.getByRole('menuitem', { name: '포트 개통 확인…' });
  await page.goto('/tests/ui/fixtures/connection-enter.html');
  await row.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '에이전트 시작…' })).toBeVisible();
  await expect(item).toHaveCount(0);

  await page.goto('/tests/ui/fixtures/connection-enter.html?handoff');
  await row.click({ button: 'right' });
  await item.click();
  // The host is checked from this PC, and the tool that receives it starts nothing.
  expect(await page.evaluate(() => window.__connectionEnter.handoffs)).toEqual([
    { kind: 'portOpenCheck', host: '127.0.0.1', profileId: null },
  ]);
});
