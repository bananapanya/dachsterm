// The app's own resource view in the real app (WebView2): the status bar's CPU and memory, the
// breakdown into the app, its web view and the shells, and a local tab's shell measured as its own.
// A Command Prompt tab starts PowerShell holding a 200 MB string in a busy loop for 25 seconds;
// the tab's figure must take it in, and let it go once PowerShell has ended.
import { expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';

if (process.platform !== 'win32') throw new Error('Windows WebView2 is required.');

const units = { MB: 1024 ** 2 };
/** The focused tab's figure as numbers: its `data-cpu` (empty before an interval) and `data-memory`. */
async function reading(figure) {
  const [cpu, memory] = await Promise.all([
    figure.getAttribute('data-cpu'),
    figure.getAttribute('data-memory'),
  ]);
  return memory === null ? null : { cpu: cpu ? Number(cpu) : null, memory: Number(memory) };
}

const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-resources-'));
let opened;
try {
  opened = await launchNativeApp({ directory });
  const { page } = opened;
  const bar = page.locator('.app-resources-bar');
  await expect(bar).toBeVisible({ timeout: 15000 });
  // The second reading has an interval, so CPU turns from a dash into a number.
  await expect(bar).toHaveAttribute('aria-label', /CPU [\d.]+% · 메모리 [\d.]+ (MB|GB)/, {
    timeout: 10000,
  });
  console.log('PASS the status bar shows the app CPU and memory');
  // WDDM drivers publish per-process GPU counters; a machine without them shows a dash.
  const gpu = await expect(bar)
    .toHaveAttribute('aria-label', /GPU [\d.]+%/, { timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  console.log(gpu ? 'PASS the status bar shows the app GPU' : 'SKIP no GPU counters here');

  await page.locator('.local-targets').getByTitle('명령 프롬프트 새 터미널 열기').click();
  const cmd = page.getByRole('region', { name: '명령 프롬프트 터미널', exact: true });
  await expect(cmd.locator('.xterm-accessibility-tree')).toContainText('>', { timeout: 15000 });
  const figure = page.locator('.status-tab-resources');
  await expect(figure).toHaveAttribute('data-cpu', /^[\d.]+$/, { timeout: 10000 });
  await expect(figure).toContainText(/CPU[\d.]+%/);
  const idle = await reading(figure);
  console.log(`PASS the focused local tab shows its shell: ${await figure.textContent()}`);

  await cmd.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type(
    `powershell -NoProfile -Command "$s = 'x' * 100MB; $end = (Get-Date).AddSeconds(25); while ((Get-Date) -lt $end) { $null = $s.Length }"`,
  );
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await reading(figure))?.memory ?? 0, { timeout: 30000 })
    .toBeGreaterThan(idle.memory + 150 * units.MB);
  await expect
    .poll(async () => (await reading(figure))?.cpu ?? 0, { timeout: 15000 })
    .toBeGreaterThan(0.5);
  console.log(`PASS the tab takes in what its shell started: ${await figure.textContent()}`);

  await bar.click();
  const details = page.getByRole('region', { name: 'DachsTerm 사용량 상세' });
  await expect(details).toBeVisible();
  /** A row's cells after its heading: CPU, memory and, for a part, its process count. */
  const cells = (name) =>
    details
      .getByRole('row', { name: new RegExp(`^${name}`) })
      .getByRole('cell')
      .allTextContents();
  expect((await cells('앱 본체')).at(-1)).toBe('1');
  // WebView2 runs a browser, a GPU and at least one renderer process.
  const webviewCells = await cells('화면\\(WebView\\)');
  expect(Number(webviewCells.at(-1))).toBeGreaterThanOrEqual(3);
  const shellRow = details.getByRole('row', { name: /^명령 프롬프트 로컬 셸/ });
  await expect(shellRow).toContainText(/MB/);
  console.log(`PASS the details split the app, WebView (${webviewCells.at(-1)}) and the shell tab`);
  // Four trends: CPU, memory, GPU and network, each a line once two readings are in.
  await expect(details.locator('.rm-card')).toHaveCount(4);
  await expect(details.locator('.rm-card polyline').first()).toBeAttached();
  console.log('PASS the details draw the four trends');
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);

  await expect
    .poll(async () => (await reading(figure))?.memory ?? Infinity, {
      timeout: 40000,
    })
    .toBeLessThan(idle.memory + 50 * units.MB);
  console.log(`PASS the tab lets go when the process ends: ${await figure.textContent()}`);

  await page.getByRole('button', { name: '명령 프롬프트 탭 닫기', exact: true }).click();
  await expect(figure).toHaveCount(0);
  await opened.stop();
  opened = undefined;
} finally {
  await opened?.stop({ force: true });
  // WebView2's processes may still hold the profile for a moment after the app has ended.
  await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
