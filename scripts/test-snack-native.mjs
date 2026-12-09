import { expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import { openGame } from './native-workspace.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-snack-'));
const name = '닥스의 간식 타임';
const cycles = process.argv.includes('--soak') ? 100 : 30;
let app;
try {
  app = await launchNativeApp({ directory });
  const { page } = app;
  const cdp = process.platform === 'win32' ? await page.context().newCDPSession(page) : null;
  // The desktop can switch to another window during this real-time round. Exercise focus loss
  // explicitly below so unrelated desktop activity doesn't leave the test waiting on a paused game.
  await cdp?.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.evaluate(() => {
    Math.random = () => 0.5;
    const request = window.requestAnimationFrame.bind(window);
    window.snackTestFrames = 0;
    window.requestAnimationFrame = (callback) =>
      request((now) => {
        window.snackTestFrames++;
        callback(now);
      });
  });
  const board = page.getByRole('group', { name: '닥스의 간식 타임 게임판' });
  const start = page.getByRole('button', { name: '게임 시작', exact: true });
  const close = page.getByRole('button', { name: name + ' 탭 닫기', exact: true });
  await openGame(page, name);
  await start.click();
  await expect(page.locator('.snack-order')).toHaveText(/주문 완성.*40점/, { timeout: 15000 });
  await page.keyboard.press('p');
  await expect(page.getByRole('button', { name: '계속하기' })).toBeVisible();
  const paused = await board.evaluate((element) => element.innerHTML);
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect(await board.evaluate((element) => element.innerHTML)).toBe(paused);
  await page.getByRole('button', { name: '계속하기' }).click();
  await expect(page.locator('.snack-order')).toHaveText(/주문 완성.*60점/, { timeout: 25000 });
  await expect(page.locator('.snack-receipt')).toHaveText(/2\/3.*100점/, { timeout: 45000 });
  await board.getByRole('button', { name: '다시 시작' }).click();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: /대시 ·/ })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.getByRole('button', { name: '계속하기' })).toBeVisible();
  await close.click();
  for (let cycle = 1; cycle <= cycles; cycle++) {
    await openGame(page, name);
    await start.click();
    const item = board.locator('.snack-item').first();
    await expect(item).toBeVisible();
    const refs = cdp
      ? await item.evaluateHandle((element) => [
          new WeakRef(element),
          new WeakRef(element.closest('.snack-board')),
        ])
      : null;
    await close.click();
    await expect(board).toHaveCount(0);
    if (refs) {
      await expect
        .poll(async () => {
          await cdp.send('HeapProfiler.collectGarbage');
          return refs.evaluate((nodes) => nodes.every((ref) => !ref.deref()));
        })
        .toBe(true);
      await refs.dispose();
    }
    if ([5, 15, 30, 60, 100].includes(cycle)) {
      const idleFrames = await page.evaluate(async () => {
        const startFrames = window.snackTestFrames;
        await new Promise((resolve) => setTimeout(resolve, 300));
        return window.snackTestFrames - startFrames;
      });
      expect(idleFrames).toBe(0);
      console.log(
        `After ${cycle} closures: ${await page.locator('.app-resources-bar').getAttribute('aria-label')}`,
      );
      if (cdp) {
        await cdp.send('HeapProfiler.collectGarbage');
        const { usedSize } = await cdp.send('Runtime.getHeapUsage');
        const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
        console.log(
          `Closed ${cycle} rounds: ${(usedSize / 1048576).toFixed(2)} MiB JS heap, ${nodes} DOM nodes, ${jsEventListeners} listeners, ${idleFrames} idle frames`,
        );
      }
      const bar = page.locator('.app-resources-bar');
      await bar.click();
      const details = page.locator('.app-resources-table').first();
      for (const label of ['앱 본체', '화면(WebView)']) {
        const row = details.getByRole('row', { name: new RegExp(label.replace(/[()]/g, '\\$&')) });
        console.log(`${label}: ${await row.getByRole('cell').nth(1).textContent()}`);
      }
      await page.keyboard.press('Escape');
    }
  }
  await cdp?.detach();
  console.log(`PASS snack courses, pause, results, replay, dash and ${cycles} tab closures`);
} finally {
  await app?.stop();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
