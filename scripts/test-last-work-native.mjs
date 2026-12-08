// The last work (AW.12) in the built app, killed and started again on the same isolated data:
// two local shell tabs (Windows PowerShell, or the Mac's own) side by side in their own folders, the right one running an agent,
// and an SSH tab in a window of its own against a throwaway OpenSSH container. After the kill the
// next start brings both tabs back in their folders, types one line that continues the agent by
// its session ID, and opens the SSH tab's window again in its folder. Then "ask" offers the work
// on the start screen without opening it, and "off" opens nothing.
//
// The first run's agent is a stand-in: a Node process the tab runs, tied to a session ID through a
// made-up Claude Code folder (CLAUDE_CONFIG_DIR). After the restart the line typed to continue it
// is read off the screen. Where `claude` is installed it starts with that made-up folder, so it
// shows its first-run screen without an account and sends nothing. The fixture's throwaway
// password is typed into the sign-in window each time and never saved or printed. On a Mac `claude`
// is always a stand-in that only waits, and zsh reads a made-up folder instead of the user's.
//
// `--local` leaves out the SSH tab and its window, for a computer without Docker.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cdLine, cleanShell, mac, shellRow, windows } from './lib/local-shell.mjs';
import { launchNativeApp, testBinary } from './lib/native-app.mjs';
import {
  chooseTabMenu,
  focusPane,
  openNewConnectionForm,
  showSidebarView,
} from './native-workspace.mjs';

const withSsh = !process.argv.includes('--local');
const executable = process.env.DACHSTERM_EXE ?? testBinary();
const made = mkdtempSync(path.join(tmpdir(), 'dachsterm-aw12-'));
// The Mac's temporary folder is a link, and the tabs report the folder behind it.
const directory = mac ? realpathSync.native(made) : made;
const left = path.join(directory, 'left');
const right = path.join(directory, 'right');
const claudeHome = path.join(directory, 'claude');
const sessions = path.join(claudeHome, 'sessions');
const holder = path.join(directory, 'holder.js');
const sessionId = randomUUID();
const fixture = `dachsterm-aw12-${randomUUID()}`;
const REMOTE = '/tmp/aw12 folder';
const SSH = 'AW12 서버';
for (const dir of [left, right, sessions]) mkdirSync(dir, { recursive: true });
// The agent of the first run: lives until the tab ends it.
writeFileSync(holder, "console.log('AW12PID=' + process.pid);\nsetInterval(() => {}, 1000);\n");

const bin = path.join(directory, 'bin');
if (mac) {
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexec sleep 600\n', { mode: 0o755 });
}
const shellEnv = cleanShell(directory, bin);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docker = (args) => {
  const r = spawnSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  if (r.status !== 0) throw new Error(`Fixture operation failed: docker ${args[0]}`);
  return r.stdout.trim();
};
/** Node processes this check started, ended at the end whatever happens. */
const started = new Set();
let opened;
let created = false;

async function launch() {
  opened = await launchNativeApp({
    executable,
    directory,
    lastWork: true,
    env: { ...shellEnv, CLAUDE_CONFIG_DIR: claudeHome },
  });
  opened.page.setDefaultTimeout(20000);
  return opened.page;
}
async function crash() {
  await opened?.stop({ force: true });
  opened = undefined;
  await sleep(1000);
}
const invoke = (page, command, args = {}) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);

const shellButton = (page) => shellRow(page);
const panes = (page) => page.locator('.pane-cell .terminal-pane');
async function panesInOrder(page) {
  const all = await panes(page).all();
  const placed = await Promise.all(all.map(async (p) => ({ p, x: (await p.boundingBox()).x })));
  return placed.sort((a, b) => a.x - b.x).map(({ p }) => p);
}
const screen = (pane) => pane.locator('.xterm-accessibility-tree');
const ready = (pane) => expect(screen(pane)).toContainText(/\S/, { timeout: 20000 });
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
  if (expected) await expect(screen(pane)).toContainText(expected, { timeout: 20000 });
}
const quote = (text) => `'${text.replaceAll("'", "''")}'`;
const cd = (dir, mark) =>
  windows
    ? `Set-Location -LiteralPath ${quote(dir)}; Write-Output ('${mark}' + '_CD')`
    : cdLine(dir, `${mark}_CD`);
/** Prints `<mark>_HERE=True` in that folder. The typed line itself does not hold it. */
const isHere = (dir, mark) =>
  windows
    ? `Write-Output ('${mark}_HERE=' + ((Get-Location).Path -eq ${quote(dir)}))`
    : `[ "$PWD" = '${dir}' ] && echo "${mark}_HERE="True || echo "${mark}_HERE="False`;

/** The window of a detached tab, once it appears. */
async function detachedPage(page) {
  let found;
  await expect
    .poll(
      () => {
        found = opened.browser
          .contexts()
          .flatMap((c) => c.pages())
          .find((p) => p !== page && p.url().includes('detached='));
        return Boolean(found);
      },
      { timeout: 30000 },
    )
    .toBe(true);
  return found;
}
/** The kept last work once it holds what `check` waits for. */
async function lastWork(page, check) {
  let work;
  for (const end = Date.now() + 30000; Date.now() < end; await sleep(500)) {
    work = await invoke(page, 'last_work_get');
    if (work && check(work)) return work;
  }
  // Names and folders only: the last work keeps no secret.
  throw new Error(`The last work is not as expected: ${JSON.stringify(work)}`);
}
/** Sets what the next start does, kept on disk before the app is killed. */
async function setStart(page, value) {
  await page.evaluate((v) => localStorage.setItem('dachsterm.lastWork.start', v), value);
  // WebView2 writes local storage to disk a few seconds after a change.
  await sleep(8000);
}
async function signIn(page, password) {
  const login = page
    .getByRole('dialog')
    .filter({ has: page.getByLabel('비밀번호', { exact: true }) });
  await login.getByLabel('비밀번호', { exact: true }).fill(password);
  await login.getByRole('button', { name: '연결', exact: true }).click();
}

try {
  if (withSsh) {
    docker(['build', '-q', '-t', 'dachsterm-openssh-probe', 'tests/openssh']);
    docker([
      'run',
      '-d',
      '--rm',
      '--name',
      fixture,
      '--label',
      'app.dachsterm.purpose=last-work-verification',
      '-p',
      '127.0.0.1::22',
      '--tmpfs',
      '/run/probe:rw,noexec,nosuid,mode=0700',
      'dachsterm-openssh-probe',
    ]);
    created = true;
    for (let i = 0; ; i++) {
      const r = spawnSync('docker', ['exec', fixture, 'test', '-f', '/run/probe/ready'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      if (r.status === 0) break;
      if (i > 120) throw new Error('Fixture startup timeout');
      await sleep(250);
    }
    docker(['exec', '-u', 'probe', fixture, 'mkdir', '-p', REMOTE]);
  } else console.log('SKIP the SSH tab and its window: --local');
  const port = withSsh && docker(['port', fixture, '22/tcp']).split(':').at(-1);
  const password = () => docker(['exec', fixture, 'cat', '/run/probe/password']);
  const fingerprint =
    withSsh &&
    docker(['exec', fixture, 'ssh-keygen', '-lf', '/run/probe/host.pub']).split(/\s+/)[1];

  // First run: an SSH tab moved to its own window, then two shells side by side.
  let page = await launch();
  await expect(shellButton(page)).toBeVisible();
  let detached;
  if (withSsh) {
    await openNewConnectionForm(page);
    const form = page.getByRole('dialog');
    await form.getByLabel('이름', { exact: true }).fill(SSH);
    await form.getByLabel('호스트', { exact: true }).fill('127.0.0.1');
    await form.getByLabel('포트', { exact: true }).fill(port);
    await form.getByLabel('사용자', { exact: true }).fill('probe');
    await form.getByLabel('비밀번호', { exact: true }).fill(password());
    // The password is used for this connection only: nothing goes to the OS credential store.
    await expect(form.getByLabel('인증정보 보관', { exact: true })).toHaveValue('keep');
    await form.getByRole('button', { name: '저장 후 연결', exact: true }).click();
    await expect(page.locator('.trust-card code')).toHaveText(fingerprint);
    await page.getByRole('button', { name: '지문 확인 · 신뢰하고 연결', exact: true }).click();
    const ssh = page.getByRole('region', { name: `${SSH} 터미널`, exact: true });
    await expect(ssh.locator('.connection-message')).toContainText('연결됨');
    await type(ssh, `cd '${REMOTE}' && echo "AW12""_SSH_CD"`, 'AW12_SSH_CD');
    // The tab knows its folder once its next prompt says so; the file view follows it.
    await showSidebarView(page, '파일');
    await expect(page.getByLabel('원격 경로', { exact: true })).toHaveAttribute(
      'data-path',
      REMOTE,
    );
    await chooseTabMenu(page, '새 창으로 분리', ssh);
    detached = await detachedPage(page);
    await expect(detached.locator('.detached-grid > .terminal-pane')).toBeVisible();
  }

  // A connected SSH tab turned the side bar to its files.
  await showSidebarView(page, '연결');
  await shellButton(page).click();
  await expect(panes(page)).toHaveCount(1);
  await ready(panes(page).first());
  await type(panes(page).first(), cd(left, 'AW12L'), 'AW12L_CD');
  await chooseTabMenu(page, '같은 경로로 오른쪽에 분할');
  await expect(panes(page)).toHaveCount(2);
  let [leftPane, rightPane] = await panesInOrder(page);
  await ready(rightPane);
  await type(rightPane, cd(right, 'AW12R'), 'AW12R_CD');
  await type(
    rightPane,
    windows ? `& ${quote(process.execPath)} ${quote(holder)}` : `'${process.execPath}' '${holder}'`,
    /AW12PID=\d+/,
  );
  const pid = Number(/AW12PID=(\d+)/.exec(await screen(rightPane).textContent())[1]);
  started.add(pid);
  // The made-up Claude Code folder says this process runs the session, as Claude Code's own does.
  writeFileSync(
    path.join(sessions, `${pid}.json`),
    JSON.stringify({
      pid,
      sessionId,
      cwd: right,
      startedAt: Date.now(),
      status: 'busy',
      statusUpdatedAt: Date.now(),
      version: '2.1.337',
    }),
  );

  let work = await lastWork(page, (w) => {
    const root = w.data.root;
    return (
      root.type === 'split' &&
      root.children.every((g) => g.tabs?.[0]?.folder) &&
      root.children[1].tabs[0].agent?.session === sessionId &&
      (!withSsh || w.data.windows?.[0]?.tab.folder === REMOTE)
    );
  });
  assert.equal(work.data.v, 2);
  assert.equal(work.tries, 0);
  assert.deepEqual(
    work.data.root.children.map((g) => g.tabs[0].folder),
    [left, right],
  );
  assert.deepEqual(work.data.root.children[1].tabs[0].agent, {
    program: 'claude',
    session: sessionId,
  });
  assert.ok(!('agent' in work.data.root.children[0].tabs[0]), 'the plain shell runs no agent');
  const [saved] = work.data.windows ?? [];
  if (withSsh) {
    assert.equal(saved.tab.label, SSH);
    assert.ok(saved.bounds?.width > 0 && saved.bounds?.height > 0, 'the window keeps its place');
  } else assert.ok(!saved, 'no window of its own');
  // Only names, folders and the session ID: nothing the terminals printed or were typed.
  const text = JSON.stringify(work.data);
  for (const absent of ['AW12L_CD', 'AW12PID', 'Set-Location', 'holder.js'])
    assert.ok(!text.includes(absent));
  // Another window cannot replace the last work: only the main window keeps it.
  if (withSsh)
    await expect(
      detached.evaluate(() => window.__TAURI_INTERNALS__.invoke('last_work_save', { data: null })),
    ).rejects.toBeTruthy();
  console.log(
    `PASS the last work keeps both shells with their folders, the agent session${withSsh ? ' and the window' : ''}`,
  );

  // The app dies. The next start opens it all again.
  await crash();
  page = await launch();
  if (withSsh) await signIn(page, password());
  await expect(panes(page)).toHaveCount(2);
  [leftPane, rightPane] = await panesInOrder(page);
  const leftBox = await leftPane.boundingBox();
  const rightBox = await rightPane.boundingBox();
  assert.ok(leftBox.x + leftBox.width <= rightBox.x + 1, 'the two tabs are side by side');
  // One line, with the session ID and the app's status hooks: no prompt follows it.
  const line = new RegExp(`claude--settings\\S*claude-status-hooks\\.json--resume${sessionId}`);
  await expect
    .poll(async () => (await screen(rightPane).textContent()).replace(/\s+/g, ''), {
      timeout: 30000,
    })
    .toMatch(line);
  await expect(rightPane.locator('.connection-message')).not.toContainText('가장 최근 대화');
  await ready(leftPane);
  await type(leftPane, isHere(left, 'AW12L'), 'AW12L_HERE=True');
  console.log(
    'PASS after the kill both shells open side by side in their folders, and the agent continues by its ID',
  );

  if (withSsh) {
    detached = await detachedPage(page);
    const windowPane = detached.locator('.detached-grid > .terminal-pane');
    await expect(windowPane.locator('.connection-message')).toContainText('연결됨');
    await type(windowPane, 'echo "AW12_PWD=$PWD"', `AW12_PWD=${REMOTE}`);
    const [reported] = await invoke(page, 'detached_windows');
    assert.equal(reported.label, SSH);
    for (const side of ['width', 'height'])
      assert.ok(
        Math.abs(reported.bounds[side] - saved.bounds[side]) <= 2,
        `the window keeps its ${side}`,
      );
    console.log('PASS the SSH tab opens in its own window again, in its folder and size');
  }
  await expect(page.locator('.app-error')).toHaveCount(0);

  // Restored and written again: the try is cleared, and the agent is now the one the app started.
  work = await lastWork(
    page,
    (w) =>
      w.tries === 0 &&
      (w.data.windows?.length ?? 0) === (withSsh ? 1 : 0) &&
      w.data.root.type === 'split',
  );
  assert.equal(work.data.root.children[1].tabs[0].agent?.session, sessionId);

  // "Ask": the next start offers it on the start screen and opens nothing by itself.
  await setStart(page, 'ask');
  await crash();
  page = await launch();
  const card = page.getByRole('region', { name: '지난 작업' });
  await expect(
    card.getByRole('button', { name: `지난 작업 복원(탭 ${withSsh ? 3 : 2}개, 에이전트 1개)` }),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await sleep(3000);
  await expect(panes(page)).toHaveCount(0);
  // Unanswered, the offer keeps the work as it was.
  const kept = (await invoke(page, 'last_work_get')).data;
  assert.equal(kept.windows?.length ?? 0, withSsh ? 1 : 0);
  assert.equal(kept.root.children.length, 2);
  console.log(
    'PASS "ask" offers the last work as a card with its tabs and agents, opening nothing',
  );

  // "Off": the next start opens nothing and offers nothing.
  await setStart(page, 'off');
  await crash();
  page = await launch();
  await expect(shellButton(page)).toBeVisible();
  await sleep(3000);
  await expect(panes(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: '지난 작업' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  console.log('PASS "off" opens and offers nothing');
} finally {
  await opened?.stop({ force: true }).catch(() => {});
  for (const pid of started) {
    if (mac) {
      const name = spawnSync('/bin/ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' });
      if (/node$/.test(name.stdout.trim())) process.kill(pid, 'SIGKILL');
    } else
      spawnSync('taskkill', ['/F', '/PID', String(pid), '/FI', 'IMAGENAME eq node.exe'], {
        stdio: 'ignore',
        windowsHide: true,
      });
  }
  if (created) spawnSync('docker', ['rm', '-f', fixture], { stdio: 'ignore', windowsHide: true });
  if (existsSync(directory))
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
