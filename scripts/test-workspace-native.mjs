// Local PTY integration in the built app: WebView2 on Windows, the debug build's test channel on
// macOS. Isolated app data; no remote credentials. Fullscreen and the drawn window buttons are
// Windows only: full screen on a Mac takes the person to a Space of its own, and macOS draws the
// window buttons itself.
import { expect } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanShell, mac, shellRow, windows } from './lib/local-shell.mjs';
import { launchNativeApp } from './lib/native-app.mjs';
import { arrangeTabs, chooseTabMenu, inputPick, inputScope } from './native-workspace.mjs';

const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-workspace-'));
const env = cleanShell(directory);
let app, browser, opened;
async function launch() {
  opened = await launchNativeApp({ directory, env });
  ({ app, browser } = opened);
  await expect(opened.page.getByRole('heading', { name: '서버 작업의 편안한 시작' })).toBeVisible();
  return opened.page;
}
async function shutdown() {
  await opened?.stop();
  opened = undefined;
  browser = undefined;
}
let page;
try {
  page = await launch();
  const invoke = (command, args = {}) =>
    page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
      command,
      args,
    });
  for (let i = 0; i < 3; i++) {
    await shellRow(page, '명령 프롬프트').click();
    await expect(page.locator('.terminal-pane:not([hidden]) .connection-message')).toContainText(
      windows ? '로컬 · 명령 프롬프트' : /로컬 · .*기본 셸/,
    );
    await expect(
      page.locator('.terminal-pane:not([hidden]) .xterm-accessibility-tree'),
    ).toContainText(windows ? '>' : '%');
  }
  const ids = await page
    .locator('.terminal-pane')
    .evaluateAll((elements) => elements.map((e) => e.getAttribute('data-connection-id')));
  const pane = (id) => page.locator(`.terminal-pane[data-connection-id="${id}"]`);
  for (const id of ids)
    await pane(id)
      .locator('.xterm')
      .evaluate((e) => (e.dataset.instance = 'original'));
  await arrangeTabs(page, '2 × 2');
  await expect.poll(async () => (await invoke('broadcast_status')).targets.length).toBe(3);
  await expect(inputScope(page, '전체')).toBeEnabled();
  await inputScope(page, '전체').check();
  await expect.poll(async () => (await invoke('broadcast_status')).selected.length).toBe(3);
  async function command(id, marker) {
    const input = pane(id).locator('.xterm-helper-textarea');
    await input.focus();
    // Split, so the typed line itself does not hold the marker.
    await input.evaluate(
      (e, line) => {
        const data = new DataTransfer();
        data.setData('text/plain', line);
        e.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      windows ? `echo DACHSTERM^${marker}` : `echo DACHSTERM""${marker}`,
    );
    await input.press('Enter');
    await expect(pane(id).locator('.xterm-accessibility-tree')).toContainText(`DACHSTERM${marker}`);
  }
  await command(ids[0], 'ALL_OK');
  for (const id of ids)
    await expect(pane(id).locator('.xterm-accessibility-tree')).toContainText('DACHSTERMALL_OK');
  // A multi-line paste names how many panes it reaches before anything is sent.
  await pane(ids[0])
    .locator('.xterm-helper-textarea')
    .evaluate((e) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'echo NOT_SENT_1\necho NOT_SENT_2\n');
      e.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
  await expect(pane(ids[0]).locator('.paste-reach')).toContainText('동시 입력 중 · 3개 창');
  await pane(ids[0]).getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.locator('footer.status-bar')).toHaveClass(/input-sending/);
  await expect(page.locator('.pane-cell.broadcast-target')).toHaveCount(3);
  await page.getByRole('button', { name: '대상 변경', exact: true }).click();
  await expect(inputPick(page, ids[2])).toBeChecked();
  await inputPick(page, ids[2]).uncheck();
  await expect.poll(async () => (await invoke('broadcast_status')).selected.length).toBe(2);
  await expect(page.locator('.pane-cell.broadcast-target')).toHaveCount(2);
  await command(ids[0], 'SOME_OK');
  await expect(pane(ids[1]).locator('.xterm-accessibility-tree')).toContainText('DACHSTERMSOME_OK');
  await expect(pane(ids[2]).locator('.xterm-accessibility-tree')).not.toContainText(
    'DACHSTERMSOME_OK',
  );
  await command(ids[2], 'OUTSIDE_OK');
  for (const id of ids.slice(0, 2))
    await expect(pane(id).locator('.xterm-accessibility-tree')).not.toContainText(
      'DACHSTERMOUTSIDE_OK',
    );
  const handle = page.getByRole('separator', { name: '사이드바 너비' });
  const rect = await handle.boundingBox();
  await page.mouse.move(rect.x + 2, rect.y + 80);
  await page.mouse.down();
  await page.mouse.move(rect.x + 42, rect.y + 80, { steps: 8 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute('aria-valuenow', '280');
  /** On a Mac the window stays as it is: its full screen would switch the person's Space. */
  const fullscreen = async (on) => {
    if (mac) return;
    await page.keyboard.press('F11');
    await expect.poll(() => invoke('plugin:window|is_fullscreen', { label: 'main' })).toBe(on);
  };
  if (mac) console.log('SKIP F11 full screen: on a Mac it would switch the Space on screen');
  await fullscreen(true);
  if (!mac) {
    await expect(page.locator('.toolbar')).toBeHidden();
    await expect(page.locator('#workspace-sidebar')).toBeHidden();
  }
  await expect(page.locator('.terminal-pane:visible')).toHaveCount(3);
  await page.keyboard.press('ControlOrMeta+Shift+Enter');
  await expect(page.locator('.terminal-pane:visible')).toHaveCount(1);
  await expect(pane(ids[2])).toBeVisible();
  // Zoom hides the other panes, so they stop taking input.
  await expect.poll(async () => (await invoke('broadcast_status')).selected.length).toBe(0);
  await expect(page.locator('footer.status-bar')).toContainText('보이는 창이 바뀌어');
  await page.keyboard.press('ControlOrMeta+Shift+Enter');
  await expect(page.locator('.terminal-pane:visible')).toHaveCount(3);
  await mkdir('test-results-native', { recursive: true });
  await page.screenshot({ path: path.resolve('test-results-native/unified-fullscreen-multi.png') });
  // The status bar stays in fullscreen, where the input scope and program guide live.
  await expect(page.locator('footer.status-bar')).toBeVisible();
  await fullscreen(false);
  await expect(handle).toHaveAttribute('aria-valuenow', '280');
  for (const id of ids)
    await expect(pane(id).locator('.xterm')).toHaveAttribute('data-instance', 'original');
  await arrangeTabs(page, '하나로');
  await expect.poll(async () => (await invoke('broadcast_status')).selected.length).toBe(0);
  await expect(page.getByRole('radiogroup', { name: '입력 범위' })).toBeHidden();
  await fullscreen(true);
  await expect(page.locator('.terminal-pane:visible')).toHaveCount(1);
  await fullscreen(false);
  await expect(page.locator('.toolbar')).toBeVisible();
  await arrangeTabs(page, '좌우');
  // The shortcut only opens the pick; it never starts sending by itself.
  await page.keyboard.press('ControlOrMeta+Shift+M');
  await expect(inputScope(page, '선택')).toBeChecked();
  expect((await invoke('broadcast_status')).selected.length).toBe(0);
  await page.keyboard.press('ControlOrMeta+Shift+M');
  await expect(inputScope(page, '개별')).toBeChecked();
  await inputScope(page, '전체').check();
  await expect.poll(async () => (await invoke('broadcast_status')).selected.length).toBe(2);
  // The focused tab stays on screen, sharing the left group with the first tab.
  await chooseTabMenu(page, '연결 종료', pane(ids[2]));
  await expect.poll(async () => (await invoke('broadcast_status')).selected.length).toBe(0);
  await expect(page.locator('footer.status-bar')).toContainText('대상 연결이 끊겨');
  for (const id of ids)
    await expect(pane(id).locator('.xterm')).toHaveAttribute('data-instance', 'original');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight');
  await expect(page.locator('.pane-cell.focused .terminal-pane')).toHaveAttribute(
    'data-connection-id',
    ids[1],
  );
  await page.keyboard.press('ControlOrMeta+Alt+ArrowLeft');
  await expect(page.locator('.pane-cell.focused .terminal-pane')).toHaveAttribute(
    'data-connection-id',
    ids[2],
  );
  const divider = page.getByRole('separator', { name: '칸 크기 조절' });
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  const savedLayout = await page.evaluate(() => localStorage.getItem('dachsterm.layout'));
  const leftWidth = await page
    .locator('.tab-strip')
    .first()
    .evaluate((e) => e.offsetWidth);
  await shutdown();
  expect(app.exitCode).toBe(0);
  page = await launch();
  expect(await page.evaluate(() => localStorage.getItem('dachsterm.layout'))).toBe(savedLayout);
  await expect(page.locator('.terminal-pane')).toHaveCount(0);
  await expect(page.locator('.tab-strip')).toHaveCount(1);
  for (let i = 0; i < 2; i++) await shellRow(page, '명령 프롬프트').click();
  await expect(page.locator('.tab-strip')).toHaveCount(2);
  await expect(page.locator('.terminal-pane:visible')).toHaveCount(2);
  // Saved sizes keep four decimals, which can land a pixel away after a restart.
  const restoredWidth = await page
    .locator('.tab-strip')
    .first()
    .evaluate((e) => e.offsetWidth);
  expect(Math.abs(restoredWidth - leftWidth)).toBeLessThanOrEqual(1);
  // One title bar: no system frame, and the drawn buttons and the empty bar act on the window.
  const windowIs = (state) => invoke(`plugin:window|is_${state}`);
  // macOS keeps its own buttons over the bar.
  expect(await windowIs('decorated')).toBe(mac);
  const titleBar = page.locator('header.toolbar');
  expect(Math.round((await titleBar.boundingBox()).height)).toBe(36);
  const drag = titleBar.locator('.title-drag');
  const maximizeFromBar = async () => {
    if (!mac) return drag.dblclick();
    // Only the second press: the first would start a window drag with the person's own pointer.
    const box = await drag.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
  };
  if (mac)
    for (const name of ['최소화', '최대화', '닫기'])
      await expect(titleBar.getByRole('button', { name, exact: true })).toHaveCount(0);
  else {
    await page.getByRole('button', { name: '최대화', exact: true }).click();
    await expect.poll(() => windowIs('maximized')).toBe(true);
    await page.getByRole('button', { name: '이전 크기로', exact: true }).click();
    await expect.poll(() => windowIs('maximized')).toBe(false);
  }
  await maximizeFromBar();
  await expect.poll(() => windowIs('maximized')).toBe(true);
  await maximizeFromBar();
  await expect.poll(() => windowIs('maximized')).toBe(false);
  const closeWindow = () =>
    page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|close'));
  // The drawn close button asks to close like the system one and the app exits cleanly.
  const exited = new Promise((resolve) => app.once('exit', resolve));
  await (
    mac ? closeWindow() : page.getByRole('button', { name: '닫기', exact: true }).click()
  ).catch(() => {
    // The page may go away before the click reports back.
  });
  await exited;
  expect(app.exitCode).toBe(0);
  await browser?.close().catch(() => {});
  page = await launch();
  if (mac) await invoke('plugin:window|minimize');
  else await page.getByRole('button', { name: '최소화', exact: true }).click();
  await expect.poll(() => windowIs('minimized')).toBe(true);
  // taskkill does not reach a minimized window; the taskbar's close does, as this request does.
  const closedMinimized = new Promise((resolve) => app.once('exit', resolve));
  await closeWindow().catch(() => {
    // The page may go away before the call reports back.
  });
  await closedMinimized;
  expect(app.exitCode).toBe(0);
  await browser?.close().catch(() => {});
  browser = undefined;
  console.log(
    windows
      ? 'PASS real local all/subset/outsider input, scope/close reset, mouse resize, native fullscreen single/multi, zoom, renderer preservation, group focus keys, restart restore, title bar maximize/restore/double-click/close/minimize.'
      : 'PASS real local all/subset/outsider input, scope/close reset, mouse resize, zoom, renderer preservation, group focus keys, restart restore, system window buttons, title bar double-click, close, close while minimized.',
  );
} catch (e) {
  if (page)
    await page
      .screenshot({ path: path.resolve('test-results-native/workspace-failure.png') })
      .catch(() => {});
  throw e;
} finally {
  await shutdown();
  // WebView2 may hold its profile for a moment; a folder left behind is no failure of the check.
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => {},
  );
}
