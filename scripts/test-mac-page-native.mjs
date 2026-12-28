// The Playwright-shaped page over the macOS test channel (M.9), against the built debug app: the
// same locators, actions and `expect` assertions the WebView2 checks use, including the shared
// helpers in native-workspace.mjs, resize, reload, page errors and snapshots. The app window
// stays invisible and never takes focus.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import {
  arrangeTabs,
  closeTerminalSettings,
  expectPtyMatchesTerminal,
  openTerminalSettings,
} from './native-workspace.mjs';

if (process.platform !== 'darwin') {
  console.log('SKIP this checks the macOS test channel; Windows uses the WebView2 port.');
  process.exit(0);
}
const executable =
  process.env.DACHSTERM_EXE ??
  path.resolve(process.env.CARGO_TARGET_DIR ?? 'target', 'debug', 'dachsterm');
const visible = process.argv.includes('--visible');
const pass = (label) => console.log(`PASS ${label}`);

const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-page-'));
const { browser, page, stop } = await launchNativeApp({ executable, directory, visible });
const pages = () => browser.contexts().flatMap((c) => c.pages());
try {
  page.setDefaultTimeout(15000);
  const search = page.getByRole('searchbox', { name: '세션 검색' });
  await search.fill('zsh');
  await expect(search).toHaveValue('zsh');
  await search.clear();
  await expect(search).toHaveValue('');
  pass('getByRole, fill and toHaveValue on a search field');

  // macOS would make the quotes curly and the hyphens a dash.
  const typed = `["x y"] --flag it's `;
  await search.focus();
  await page.keyboard.type(typed);
  await expect(search).toHaveValue(typed);
  await search.clear();
  pass('text typed into a field stays as typed');

  await assert.rejects(
    expect(page.getByRole('button')).toBeVisible({ timeout: 1000 }),
    /strict mode violation/,
  );
  await assert.rejects(
    expect(page.getByRole('dialog', { name: '없는 창' })).toBeVisible({ timeout: 500 }),
    /Timeout 500ms exceeded|element\(s\) not found/,
  );
  pass('a locator matching many elements fails strict mode, a missing one times out');

  const opened = [];
  async function openShell() {
    await page.keyboard.press('ControlOrMeta+Shift+L');
    const dialog = page.getByRole('dialog', { name: '로컬 터미널 열기' });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('button', { name: /로컬 셸/ })
      .first()
      .click();
    await expect(dialog).toBeHidden();
    const pane = page.locator('.terminal-pane').nth(opened.length);
    await expect(pane.locator('.xterm-accessibility-tree')).not.toBeEmpty({ timeout: 20000 });
    opened.push(pane);
    return pane;
  }
  async function command(text, pane) {
    await pane.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  }
  const pane = await openShell();
  await command('echo PAGE_$((6*7))', pane);
  await expect(pane.locator('.xterm-accessibility-tree')).toContainText('PAGE_42');
  pass('a shortcut, a dialog button and typing reach a local shell');

  const before = await expectPtyMatchesTerminal(pane, command);
  await page.setViewportSize({ width: 900, height: 650 });
  expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual([900, 650]);
  await expect
    .poll(async () => (await expectPtyMatchesTerminal(pane, command)).cols, { timeout: 15000 })
    .toBeLessThan(before.cols);
  await page.setViewportSize({ width: 1280, height: 820 });
  pass(`resizing the window resizes the PTY (${before.cols} columns before)`);

  const settings = await openTerminalSettings(page);
  const size = settings.getByLabel('글꼴 크기');
  // A size outside the list is offered only while it is the current one, so the check moves
  // between two listed sizes; the data folder is thrown away afterwards.
  for (const value of ['18', '14']) {
    await size.selectOption(value);
    await expect(size).toHaveValue(value);
  }
  const copy = settings.getByLabel('마우스 선택 시 자동 복사', { exact: true });
  const checked = await copy.isChecked();
  await copy.setChecked(!checked);
  await expect(copy).toBeChecked({ checked: !checked });
  await copy.setChecked(checked);
  await closeTerminalSettings(page);
  await expect(settings).toHaveCount(0);
  pass('settings: selectOption, setChecked, toBeChecked, toHaveCount');

  const second = await openShell();
  await arrangeTabs(page, '좌우');
  await expect(pane).toBeVisible();
  await expect(second).toBeVisible();
  const [left, right] = [await pane.boundingBox(), await second.boundingBox()];
  assert.ok(left.x + left.width <= right.x + 1, 'the panes sit side by side');
  pass('right-click tab menu lays out two panes side by side');

  // Detached windows (a second page) need an SSH or Telnet tab; local tabs cannot detach. The
  // native SSH checks cover them once they run on macOS.
  assert.equal(pages().length, 1, 'one window, one page');

  const shot = path.join(directory, 'pane.png');
  const box = await pane.boundingBox();
  await page.screenshot({ path: shot, clip: box });
  const png = readFileSync(shot);
  const width = png.readUInt32BE(16);
  assert.ok(
    Math.abs(width / box.width - Math.round(width / box.width)) < 0.05,
    'the clip is the pane',
  );
  pass(`a clipped snapshot of the pane (${width}×${png.readUInt32BE(20)} px)`);

  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect.poll(() => page.evaluate(() => !!window.__dachstermEvents)).toBe(true);
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error('page error check');
    }, 0),
  );
  await expect.poll(() => errors.some((m) => m.includes('page error check'))).toBe(true);
  pass('page.on("pageerror") sees an uncaught error');

  await page.reload();
  await expect(page.getByRole('searchbox', { name: '세션 검색' })).toBeVisible();
  pass('reload brings the app page back and locators work again');

  // The system glass sits behind the web view. AppKit lays both out on every resize, and a reload
  // loads the page over the custom protocol with the glass already in place.
  const root = page.locator('html');
  const glass = (on) =>
    page.evaluate((value) => localStorage.setItem('dachsterm.appearance.glass', value), String(on));
  await glass(true);
  for (let round = 0; round < 3; round++) {
    await page.reload();
    await expect(root).toHaveAttribute('data-native-glass', 'true');
    for (const [width, height] of [
      [700, 520],
      [1100, 760],
      [1280, 820],
    ]) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
    }
  }
  await glass(false);
  await page.reload();
  await expect(root).toHaveAttribute('data-native-glass', 'false');
  await expect(page.getByRole('searchbox', { name: '세션 검색' })).toBeVisible();
  pass('window glass survives reloads and resizes, and turns off');
} finally {
  await stop();
  rmSync(directory, { recursive: true, force: true });
}
