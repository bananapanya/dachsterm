// The app's own resource view in the real app: the status bar's CPU and memory, the
// breakdown into the app, its web view and the shells, and a local tab's shell measured as its own.
// A Command Prompt tab starts PowerShell (the Mac's own shell starts Node) holding 200 MB in a busy
// loop for 25 seconds; the tab's figure must take it in, and let it go once that has ended.
import { expect } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanShell, mac, shellRow as localShell } from './lib/local-shell.mjs';
import { launchNativeApp, testBinary } from './lib/native-app.mjs';

const busy = mac
  ? `'${process.execPath}' -e 'const held = Buffer.alloc(200 << 20, 1); const end = Date.now() + 25000; while (Date.now() < end) held[0]++;'`
  : `powershell -NoProfile -Command "$s = 'x' * 100MB; $end = (Get-Date).AddSeconds(25); while ((Get-Date) -lt $end) { $null = $s.Length }"`;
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
/**
 * macOS holds the app a program was started from responsible for it and for its WebKit processes:
 * here that is the terminal this check runs in, so the app would find none of its own. Finder
 * starts the app as responsible for itself, and this turns into the app the same way.
 */
async function ownApp() {
  const file = path.join(directory, 'start-app');
  const start = `#!/usr/bin/python3
import ctypes, os
c = ctypes.CDLL(None)
attributes = ctypes.c_void_p()
c.posix_spawnattr_init(ctypes.byref(attributes))
c.posix_spawnattr_setflags(ctypes.byref(attributes), ctypes.c_short(0x40))  # SETEXEC: same PID
c.responsibility_spawnattrs_setdisclaim(ctypes.byref(attributes), 1)
app = ${JSON.stringify(testBinary())}.encode()
array = lambda items: (ctypes.c_char_p * (len(items) + 1))(*items, None)
env = [k + b"=" + v for k, v in os.environb.items()]
code = c.posix_spawn(None, app, None, ctypes.byref(attributes), array([app]), array(env))
raise SystemExit(f"posix_spawn: {code}")
`;
  await writeFile(file, start, { mode: 0o755 });
  return file;
}
let opened;
try {
  opened = await launchNativeApp({
    directory,
    env: cleanShell(directory),
    ...(mac && { executable: await ownApp() }),
  });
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

  await localShell(page, '명령 프롬프트').click();
  const cmd = page.getByRole('region', {
    name: mac ? /기본 셸 터미널$/ : '명령 프롬프트 터미널',
    exact: true,
  });
  await expect(cmd.locator('.xterm-accessibility-tree')).toContainText(mac ? '%' : '>', {
    timeout: 15000,
  });
  const figure = page.locator('.status-tab-resources');
  await expect(figure).toHaveAttribute('data-cpu', /^[\d.]+$/, { timeout: 10000 });
  await expect(figure).toContainText(/CPU[\d.]+%/);
  const idle = await reading(figure);
  console.log(`PASS the focused local tab shows its shell: ${await figure.textContent()}`);

  await cmd.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type(busy);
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
  // WebView2 runs a browser, a GPU and at least one renderer process; WebKit a network, a GPU and a
  // web content process.
  const webviewCells = await cells('화면\\(WebView\\)');
  expect(Number(webviewCells.at(-1))).toBeGreaterThanOrEqual(3);
  const shellRow = details.getByRole('row', {
    name: mac ? /기본 셸 로컬 셸/ : /^명령 프롬프트 로컬 셸/,
  });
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

  await page
    .getByRole('button', {
      name: mac ? /기본 셸 탭 닫기$/ : '명령 프롬프트 탭 닫기',
      exact: true,
    })
    .click();
  await expect(figure).toHaveCount(0);
  await opened.stop();
  opened = undefined;
} finally {
  await opened?.stop({ force: true });
  // WebView2's processes may still hold the profile for a moment after the app has ended.
  await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
