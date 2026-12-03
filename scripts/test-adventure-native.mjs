import { expect } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import { openGame } from './native-workspace.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-adventure-'));
let app;
try {
  app = await launchNativeApp({ directory });
  const { page } = app;
  await openGame(page, '닥스의 모험');
  const panel = page.getByRole('tabpanel', { name: '닥스의 모험', exact: true });
  const board = panel.getByRole('group', { name: '닥스의 모험 게임판' });
  await panel.getByRole('button', { name: '도전', exact: true }).click();
  await panel.locator('.adventure-map-options summary').click();
  for (const name of ['눈바람 고개', '수정 동굴', '물길 유적', '바람숲']) {
    await panel.getByRole('button', { name, exact: true }).click();
    await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible();
    await board.evaluate(async (el) => {
      const paths = new Set([...el.querySelectorAll('image')].map((node) => node.href.baseVal));
      for (const src of paths) {
        const image = new Image();
        image.src = src;
        await image.decode();
      }
    });
  }
  await panel.locator('.adventure-map-options summary').click();
  await panel.getByRole('button', { name: '게임 시작', exact: true }).click();
  await expect(board).toHaveAttribute('data-boss-health', '10');
  await page.keyboard.down('ArrowRight');
  await expect.poll(async () => Number(await board.getAttribute('data-x'))).toBeGreaterThan(165);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => Number(await board.getAttribute('data-y'))).toBeGreaterThan(15);
  await page.keyboard.press('p');
  await expect(panel.getByRole('button', { name: '계속하기', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(panel.getByRole('status')).toHaveText('플레이 중');
  await mkdir('test-results-native', { recursive: true });
  await board.screenshot({ path: 'test-results-native/adventure.png' });
  console.log(
    'PASS native Adventure / four biome assets / difficulty / run / jump / pause / resume',
  );
} finally {
  await app?.stop();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
