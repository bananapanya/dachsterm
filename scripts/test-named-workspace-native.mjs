// Named workspaces (IX.9) in the built app with this PC's shells only: two shell tabs side by
// side, one in a folder, saved, the app restarted, and opened again. Then the folder is removed
// and the workspace opened once more: that tab starts in the home folder and says why.
// Isolated app data; no server and no credentials. Windows WebView2 runs it; macOS uses the debug
// build's test channel through native-app.mjs.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import { chooseTabMenu, choosePalette, focusPane, showSidebarView } from './native-workspace.mjs';

const windows = process.platform === 'win32';
const executable =
  process.env.DACHSTERM_EXE ??
  path.resolve(
    process.env.CARGO_TARGET_DIR ?? 'target',
    'debug',
    windows ? 'dachsterm.exe' : 'dachsterm',
  );
const directory = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'dachsterm-ix9-')));
const folder = path.join(directory, 'saved folder');
const NAME = 'IX9 검사';
let opened;

/** The shell both tabs use: Windows PowerShell, which every Windows has, or the Mac's own. */
const shellButton = (page) =>
  windows
    ? page.locator('.local-targets').getByTitle('Windows PowerShell 새 터미널 열기')
    : page.locator('.local-targets .local-target').first();
const quote = (text) => `'${text.replaceAll("'", "''")}'`;
const shell = windows
  ? {
      cd: (dir) => `Set-Location -LiteralPath ${quote(dir)}; Write-Output ('IX9' + '_CD')`,
      isHere: (dir) => `Write-Output ('IX9_HERE=' + ((Get-Location).Path -eq ${quote(dir)}))`,
      isHome: `Write-Output ('IX9_HOME=' + ((Get-Location).Path -eq $HOME))`,
      yes: 'True',
    }
  : {
      cd: (dir) => `cd '${dir}' && echo "IX9""_CD"`,
      isHere: (dir) => `[ "$PWD" = '${dir}' ] && echo "IX9_HERE=yes" || echo "IX9_HERE=no"`,
      isHome: `[ "$PWD" = "$HOME" ] && echo "IX9_HOME=yes" || echo "IX9_HOME=no"`,
      yes: 'yes',
    };

const panes = (page) => page.locator('.pane-cell .terminal-pane');
/** The panes from left to right, by where they are drawn. */
async function panesInOrder(page) {
  const all = await panes(page).all();
  const placed = await Promise.all(all.map(async (p) => ({ p, x: (await p.boundingBox()).x })));
  return placed.sort((a, b) => a.x - b.x).map(({ p }) => p);
}
async function type(pane, text, expected) {
  await focusPane(pane);
  const input = pane.locator('.xterm-helper-textarea');
  await input.focus();
  await input.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
  await input.press('Enter');
  await expect(pane.locator('.xterm-accessibility-tree')).toContainText(expected, {
    timeout: 20000,
  });
}
const ready = (pane) =>
  expect(pane.locator('.xterm-accessibility-tree')).toContainText(/\S/, { timeout: 20000 });

async function launch() {
  opened = await launchNativeApp({ executable, directory });
  const { page } = opened;
  page.setDefaultTimeout(15000);
  await expect(page.getByRole('heading', { name: '서버 작업의 편안한 시작' })).toBeVisible();
  await expect(shellButton(page)).toBeVisible({ timeout: 20000 });
  return page;
}
async function stop() {
  await opened?.stop();
  opened = undefined;
}
const invoke = (page, command, args = {}) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);

/** Opens the saved workspace from the palette, through its confirmation window. */
async function openFromPalette(page, tabs) {
  await page.keyboard.press('ControlOrMeta+Shift+P');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await palette.getByRole('combobox', { name: '명령 팔레트 검색' }).fill(NAME);
  await expect(palette.getByRole('option', { name: new RegExp(`^${NAME}`) })).toBeVisible();
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('dialog', { name: `작업 공간 열기 · ${NAME}` });
  await expect(confirm.getByRole('heading', { name: `열 탭 ${tabs}개` })).toBeVisible();
  await expect(confirm).not.toContainText('건너뜁니다');
  await expect(confirm.getByRole('button', { name: '열기' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveCount(0);
  await expect(panes(page)).toHaveCount(tabs, { timeout: 20000 });
}

try {
  mkdirSync(folder);
  let page = await launch();

  // Two shells side by side; the right one goes to the folder, which its file view follows.
  await shellButton(page).click();
  await expect(panes(page)).toHaveCount(1);
  await ready(panes(page).first());
  await chooseTabMenu(page, '같은 경로로 오른쪽에 분할');
  await expect(panes(page)).toHaveCount(2);
  let [left, right] = await panesInOrder(page);
  await ready(right);
  await type(right, shell.cd(folder), 'IX9_CD');
  await showSidebarView(page, '파일');
  await expect(
    page
      .getByRole('complementary', { name: '로컬 파일 탐색' })
      .getByLabel('로컬 경로', { exact: true }),
  ).toHaveAttribute('data-path', folder, { timeout: 15000 });

  await choosePalette(page, '지금 배치를 작업 공간으로 저장');
  const save = page.getByRole('dialog', { name: '작업 공간으로 저장' });
  await expect(save.getByRole('heading', { name: '저장할 탭 2개' })).toBeVisible();
  await expect(save).toContainText(folder);
  await save.getByLabel('이름').fill(NAME);
  await save.getByRole('button', { name: '저장', exact: true }).click();
  await expect(save).toHaveCount(0);
  const list = await invoke(page, 'named_workspace_list');
  assert.deepEqual(
    list.map((w) => w.name),
    [NAME],
  );
  const saved = await invoke(page, 'named_workspace_get', { id: list[0].id });
  assert.equal(saved.data.root.type, 'split');
  assert.equal(saved.data.root.dir, 'row');
  const [first, second] = saved.data.root.children;
  assert.equal(first.tabs.length, 1);
  assert.equal(second.tabs.length, 1);
  assert.equal(second.tabs[0].kind, 'local');
  assert.equal(second.tabs[0].folder, folder);
  assert.equal(saved.data.focused, 1);
  // Only identifiers, names and folders: nothing the shell printed or was typed.
  assert.ok(!JSON.stringify(saved.data).includes('IX9_CD'));
  console.log('PASS saved two shell tabs side by side, the right one with its folder');

  // After a restart nothing opens by itself; opening the workspace brings both back.
  await stop();
  page = await launch();
  await expect(panes(page)).toHaveCount(0);
  await openFromPalette(page, 2);
  [left, right] = await panesInOrder(page);
  const leftBox = await left.boundingBox();
  const rightBox = await right.boundingBox();
  assert.ok(leftBox.x + leftBox.width <= rightBox.x + 1, 'the two tabs are side by side');
  await ready(right);
  await type(right, shell.isHere(folder), `IX9_HERE=${shell.yes}`);
  await expect(page.locator('.app-error')).toHaveCount(0);
  console.log('PASS after a restart the workspace opens both tabs, the right one in its folder');

  // The folder is gone: that tab starts in the home folder and says so, the other is unchanged.
  await stop();
  rmSync(folder, { recursive: true, force: true });
  page = await launch();
  await openFromPalette(page, 2);
  [left, right] = await panesInOrder(page);
  await expect(right.locator('.connection-message')).toContainText(
    '저장한 폴더를 열 수 없어 홈 폴더에서 열었습니다.',
    { timeout: 20000 },
  );
  await ready(right);
  await type(right, shell.isHome, `IX9_HOME=${shell.yes}`);
  await expect(page.locator('.app-error')).toHaveCount(0);
  console.log('PASS a missing folder opens that tab in the home folder with the reason');
} finally {
  await stop();
  // WebView2 lets go of its profile folder a moment after the app exits.
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
