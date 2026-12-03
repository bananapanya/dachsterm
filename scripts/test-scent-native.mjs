import { expect } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import { openGame } from './native-workspace.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-scent-'));
let app;
try {
  app = await launchNativeApp({ directory });
  const { page } = app;
  await openGame(page, '닥스의 간식 골목');
  const panel = page.getByRole('tabpanel', { name: '닥스의 간식 골목', exact: true });
  const score = panel.locator('[data-testid="game-score"]');
  await panel.getByRole('button', { name: '산책 시작' }).click();
  await expect.poll(async () => Number(await score.textContent())).toBeGreaterThan(0);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('p');
  await expect(panel.getByRole('status')).toHaveText('일시정지');
  await panel.getByRole('button', { name: '계속하기' }).click();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await openGame(page, '닥스의 간식 골목');
  await expect(panel.getByRole('button', { name: '계속하기' })).toBeVisible();
  await panel.getByRole('button', { name: '다시 시작' }).click();
  await expect(score).toHaveText('00000');
  await expect
    .poll(() => page.evaluate(() => Number(localStorage.getItem('dachsterm.games.v1.scent'))))
    .toBeGreaterThan(0);
  await mkdir('test-results-native', { recursive: true });
  await page.screenshot({ path: 'test-results-native/scent-trail.png' });
  console.log('PASS native Treat Trail / steering / pause / tab resume / local record');
} finally {
  await app?.stop();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
