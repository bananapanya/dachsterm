// The agent monitor (AM) with the real, logged-in Claude Code on this PC, started in the app's own
// PowerShell tab: the session appears under its conversation's title, the status line's account
// limits reach the monitor when the user's settings run the guide's status line script, and the
// session leaves when its process ends. One short turn of the account is spent: it writes one file
// of a scratch Git repository, and the session's change review (AW.5) must list that file alone.
//
// Not part of a gate: it needs a logged-in `claude`, the user's own status line setting, and a
// folder Claude Code already trusts. No key is ever sent to Claude Code: the request goes in as an
// argument, so a question it asks first (trusting the folder, a first-run choice) is left for a
// person. Run `claude` once in %TEMP%\dachsterm-am-live and answer them before using this. The
// scratch repository is that folder itself: Claude Code asks again for a repository inside it.
// Its files and `.git` are removed at the end; the folder stays.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';

if (process.platform !== 'win32') throw new Error('Windows WebView2 is required.');
const claudeCommand = process.env.AM_CLAUDE ?? 'claude';
const root = process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');
const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-am-live-app-'));
/** Kept between runs, so the trust given to it once holds. */
const work = path.join(tmpdir(), 'dachsterm-am-live');
mkdirSync(work, { recursive: true });
if (existsSync(path.join(work, '.git'))) throw new Error(`${work} is already a repository.`);
const folderName = path.basename(work);
const git = (...args) => {
  const done = spawnSync(
    'git',
    ['-C', work, '-c', 'user.name=p', '-c', 'user.email=p@example.invalid', ...args],
    { encoding: 'utf8' },
  );
  if (done.status !== 0) throw new Error(`git ${args[0]} failed`);
};
git('init', '-q', '-b', 'aw5');
writeFileSync(path.join(work, 'aw5-a.txt'), 'before\n');
writeFileSync(path.join(work, 'aw5-b.txt'), 'before\n');
git('add', '.');
git('commit', '-q', '--no-gpg-sign', '-m', 'aw5');
// A change the session did not make: the review shows it only with the scope off.
writeFileSync(path.join(work, 'aw5-b.txt'), 'by hand\n');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Run from inside a Claude Code session, the app would hand its markers to the `claude` it starts,
// and that `claude` then keeps no transcript. A person starting the app has none of them.
for (const key of Object.keys(process.env))
  if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_')) delete process.env[key];

const app = await launchNativeApp({ directory: path.join(directory, 'app') });
const { page } = app;
const summary = page.locator('.agent-monitor .sr-only');
/** This folder's running session as the monitor reports it. */
const sessionOf = () =>
  page.evaluate(
    (folder) =>
      window.__TAURI_INTERNALS__
        .invoke('agent_monitor_poll', { ssh: [], wsl: false })
        .then((snapshot) => snapshot.sessions.find((s) => s.cwd?.endsWith(folder)) ?? null),
    folderName,
  );

let pid = null;
try {
  const powershell = page.locator('.local-targets').getByTitle('Windows PowerShell 새 터미널 열기');
  await expect(powershell).toBeVisible({ timeout: 15000 });
  await powershell.click();
  const shell = page.getByRole('region', { name: 'Windows PowerShell 터미널', exact: true });
  await expect(shell.locator('.xterm-accessibility-tree')).toContainText(/\S/, { timeout: 15000 });
  // A profile's prompt can take a moment after its first text; Enter before it is lost.
  await sleep(2000);
  const input = shell.locator('.xterm-helper-textarea');
  const paste = async (text) => {
    await input.focus();
    await input.evaluate((element, text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, text);
    await sleep(500);
    await input.press('Enter');
  };
  // Two short lines: a long typed line can lose its Enter in the console host (looked into
  // separately), and then nothing runs.
  await paste(`cd '${work}'`);
  await sleep(1000);
  await paste(
    `${claudeCommand} --model haiku --permission-mode acceptEdits 'Write the word changed into aw5-a.txt.'`,
  );
  await expect
    .poll(sessionOf, {
      timeout: 30000,
      message: `No session started. Claude Code may be waiting on a question in the tab: run \`claude\` once in ${work} and answer it, then run this again.`,
    })
    .not.toBeNull()
    .catch(async (error) => {
      // What the tab shows: a question Claude Code asks first, or why it did not start.
      const text = await shell.locator('.xterm-accessibility-tree').textContent();
      console.error(text.replace(/\s+/g, ' ').slice(-800));
      throw error;
    });
  const session = await sessionOf();
  pid = session.pid;
  console.log(`PASS the session started in the app's tab appears`);
  await page.locator('.toolbar-menu summary', { hasText: '도구' }).click();
  await page.getByRole('button', { name: '에이전트 세션 모니터', exact: true }).click();
  // AW.5: the review's session scope reads the same transcript again; only paths come back.
  const changes = () =>
    page.evaluate(
      (sessionId) =>
        window.__TAURI_INTERNALS__.invoke('agent_session_changes', {
          machine: 'local',
          program: 'claude',
          sessionId,
        }),
      session.sessionId,
    );
  await expect
    .poll(async () => (await changes()).paths?.map((p) => path.basename(p)), { timeout: 90000 })
    .toEqual(['aw5-a.txt']);
  expect(await changes()).toMatchObject({ kind: 'files', partial: false });
  expect(readFileSync(path.join(work, 'aw5-a.txt'), 'utf8').trim()).toBe('changed');
  console.log("PASS the session's edited file is read again from its transcript");

  // The session's menu opens its review with the scope on: the file it edited, not the other.
  // The name becomes the conversation's title after the first turn, so it is read again.
  const { name } = await sessionOf();
  await expect(summary).toContainText(name);
  const names = (await summary.innerText()).split(', ');
  const index = names.findIndex((item) => item.startsWith(`${name} `));
  expect(index).toBeGreaterThanOrEqual(0);
  const screen = page.locator('.agent-monitor [tabindex="0"]').first();
  await screen.focus();
  await sleep(300);
  await page.keyboard.press('Home');
  for (let i = 0; i < index; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+F10');
  await page
    .getByRole('menu', { name: '세션 메뉴' })
    .getByRole('menuitem', { name: '이 세션의 변경 검토' })
    .click();
  const review = page.locator('.review-pane:visible');
  const scope = review.getByRole('checkbox', { name: '이 세션이 바꾼 파일만' });
  await expect(scope).toBeChecked({ timeout: 15000 });
  await expect(review).toContainText('aw5-a.txt', { timeout: 15000 });
  await expect(review).not.toContainText('aw5-b.txt');
  await scope.uncheck();
  await expect(review).toContainText('aw5-b.txt', { timeout: 15000 });
  console.log("PASS the session menu opens the review on the session's file, all with it off");
  await page.locator('.toolbar-menu summary', { hasText: '도구' }).click();
  await page.getByRole('button', { name: '에이전트 세션 모니터', exact: true }).click();

  // The status line runs after the reply; the account's limits come with a later redraw. Only the
  // names of the keys are printed, never the values the file holds.
  const statusFile = path.join(root, 'agent-monitor', `${session.sessionId}.json`);
  let status = null;
  for (let i = 0; i < 90 && !status?.rate_limits; i++) {
    if (existsSync(statusFile)) status = JSON.parse(readFileSync(statusFile, 'utf8'));
    if (!status?.rate_limits) await sleep(1000);
  }
  if (!status?.rate_limits)
    throw new Error(
      status
        ? 'The status line gave no rate_limits.'
        : 'No status line file: check the status line setting, or whether Claude Code is waiting on a question in the tab.',
    );
  const keys = (value) =>
    Object.keys(value ?? {})
      .sort()
      .join(',');
  console.log(
    `PASS the status line gives ${Object.entries(status.rate_limits)
      .map(([k, v]) => `${k}(${keys(v)})`)
      .join(' ')} and context_window(${keys(status.context_window)})`,
  );
  const usage = await page.evaluate(() =>
    window.__TAURI_INTERNALS__
      .invoke('agent_monitor_poll', { ssh: [], wsl: false })
      .then((snapshot) => snapshot.usage),
  );
  if (!usage.fiveHour || !usage.sevenDay) throw new Error('The monitor did not take the limits.');
  const named = (await sessionOf()).name;
  await expect(summary).toContainText(named);
  console.log(
    `PASS the monitor shows the 5h and 7d limits, and names the session ${named === folderName ? 'by its folder' : 'by its conversation title'}`,
  );
  if (process.env.AM_SHOT) await page.screenshot({ path: process.env.AM_SHOT });

  process.kill(pid);
  pid = null;
  await expect.poll(sessionOf, { timeout: 30000 }).toBeNull();
  console.log('PASS the session leaves when its process ends');
} finally {
  if (pid) process.kill(pid);
  await app.stop({ force: true });
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  for (const name of ['.git', 'aw5-a.txt', 'aw5-b.txt'])
    rmSync(path.join(work, name), {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 300,
    });
}
