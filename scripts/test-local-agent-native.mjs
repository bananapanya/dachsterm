// The guessed agent state of a local tab (AW.2) in the built app (WebView2). A Windows PowerShell
// tab starts a long-lived stand-in process; a made-up Claude Code folder (CLAUDE_CONFIG_DIR, which
// Claude Code itself follows) gets a session file for that process ID, and its status goes busy →
// waiting → idle. The tab's badge must go working → blocked → done with the pane outlined, and the
// backend must tie the tab to the session ID. With `claude` installed, the real CLI is then started
// in the tab with the same folder and quit at its first screen, without a prompt: if it writes its
// session file there, the tab must be tied to its session ID too. Codex (AW.7) is a process named
// `codex` holding a session's writer lock in a made-up Codex folder (CODEX_HOME): a copy of Node
// under that name keeps the lock file open, and the session's rollout starts and ends a turn.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import { checkLiveAgents } from './lib/local-agent-live.mjs';

if (process.platform !== 'win32') throw new Error('Windows WebView2 is required.');
// `--live`: the real claude and codex instead, one short turn each (AW.1, AW.2, AW.7). Off by
// default, so no gate spends the accounts' turns.
if (process.argv.includes('--live')) {
  await checkLiveAgents();
  process.exit(0);
}

const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-local-agent-'));
const claude = path.join(directory, 'claude');
const sessions = path.join(claude, 'sessions');
mkdirSync(sessions, { recursive: true });
const holder = path.join(directory, 'holder.js');
// Prints its process ID and lives until the tab ends it.
writeFileSync(holder, "console.log('AW2PID=' + process.pid);\nsetInterval(() => {}, 1000);\n");
const sessionId = randomUUID();
const startedAt = Date.now();
const codex = path.join(directory, 'codex');
const codexId = randomUUID();
const codexLock = path.join(codex, 'thread-writer-locks', `${codexId}.lock`);
const codexRollout = path.join(
  codex,
  'sessions',
  '2026',
  '12',
  '05',
  `rollout-2026-12-05T10-00-00-${codexId}.jsonl`,
);
mkdirSync(path.dirname(codexLock), { recursive: true });
mkdirSync(path.dirname(codexRollout), { recursive: true });
writeFileSync(codexLock, '');
const codexRecord = (type, payload) =>
  `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`;
/** Node under Codex's process name, so the backend looks for Codex sessions at all. */
const codexExe = path.join(directory, 'bin', 'codex.exe');
mkdirSync(path.dirname(codexExe));
copyFileSync(process.execPath, codexExe);
const codexHolder = path.join(directory, 'codex-holder.js');
// Keeps the session's lock file open, as Codex does while it writes the session.
writeFileSync(
  codexHolder,
  `require('fs').openSync(${JSON.stringify(codexLock)}, 'r+');\n` +
    "console.log('AW7PID=' + process.pid);\nsetInterval(() => {}, 1000);\n",
);

const writeSession = (pid, status, waitingFor) =>
  writeFileSync(
    path.join(sessions, `${pid}.json`),
    JSON.stringify({
      pid,
      sessionId,
      cwd: directory,
      startedAt,
      status,
      ...(waitingFor ? { waitingFor } : {}),
      statusUpdatedAt: Date.now(),
      version: '2.1.337',
    }),
  );

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Processes this check started in the tab, with their image names, ended at the end whatever
 * happens. The name keeps a process ID the system has since given to another program safe.
 */
const started = [];
/** The first session file in the made-up folder within `ms`, or null. */
async function sessionFile(ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const name = readdirSync(sessions).find((file) => /^\d+\.json$/.test(file));
    if (name) return JSON.parse(readFileSync(path.join(sessions, name), 'utf8'));
  }
  return null;
}

let opened;
try {
  opened = await launchNativeApp({
    directory,
    env: { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex },
  });
  const { page } = opened;
  const invoke = (command) =>
    page.evaluate((name) => window.__TAURI_INTERNALS__.invoke(name), command);

  await page.locator('.local-targets').getByTitle('Windows PowerShell 새 터미널 열기').click();
  const pane = page.getByRole('region', { name: 'Windows PowerShell 터미널', exact: true });
  const screen = pane.locator('.xterm-accessibility-tree');
  // Any prompt: the user's profile may draw its own.
  await expect(screen).toHaveText(/\S/, { timeout: 20000 });
  const input = pane.locator('.xterm-helper-textarea');
  await input.focus();
  await page.keyboard.type(`& '${process.execPath}' '${holder}'`);
  await page.keyboard.press('Enter');
  await expect(screen).toContainText(/AW2PID=\d+/, { timeout: 15000 });
  const pid = Number(/AW2PID=(\d+)/.exec(await screen.textContent())[1]);
  started.push([pid, path.basename(process.execPath)]);
  console.log(`PASS the tab runs the stand-in process ${pid}`);

  const tab = page.locator('.session-tab', { hasText: 'Windows PowerShell' });
  const badge = tab.locator('.program-status');
  const outline = pane.locator('.pane-attention');
  await expect(badge).toHaveCount(0);

  writeSession(pid, 'busy');
  await expect(badge).toHaveText('작업 중', { timeout: 10000 });
  await expect(badge).toHaveAttribute('title', /에이전트 세션 파일로 추정/);
  await expect(outline).toHaveCount(0);
  const agents = await invoke('local_tab_agents');
  expect(agents).toHaveLength(1);
  expect(agents[0]).toMatchObject({ program: 'claude', sessionId, status: 'busy' });
  console.log('PASS busy shows working, and the tab is tied to the session ID');

  writeSession(pid, 'waiting', 'permission prompt');
  await expect(badge).toHaveText('입력 대기', { timeout: 10000 });
  await expect(badge).toHaveAttribute('title', /permission prompt/);
  await expect(outline).toHaveAttribute('data-state', 'blocked');
  console.log('PASS waiting shows blocked with the outline');

  writeSession(pid, 'busy');
  await expect(badge).toHaveText('작업 중', { timeout: 10000 });
  writeSession(pid, 'idle');
  await expect(badge).toHaveText('완료', { timeout: 10000 });
  await expect(outline).toHaveAttribute('data-state', 'done');
  console.log('PASS busy then idle shows done');

  // Ending the stand-in brings the prompt back; the finished result stays until the user acts.
  await input.focus();
  await page.keyboard.press('Control+C');
  await expect.poll(() => invoke('local_tab_agents'), { timeout: 10000 }).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(badge).toHaveCount(0, { timeout: 10000 });
  rmSync(path.join(sessions, `${pid}.json`), { force: true });
  console.log('PASS an ended process ties nothing, and a key clears the result');

  writeFileSync(
    codexRollout,
    codexRecord('session_meta', { id: codexId, cwd: directory, cli_version: '0.155.1' }) +
      codexRecord('event_msg', { type: 'task_started', turn_id: 't1' }),
  );
  await input.focus();
  await page.keyboard.type(`& '${codexExe}' '${codexHolder}'`);
  await page.keyboard.press('Enter');
  await expect(screen).toContainText(/AW7PID=\d+/, { timeout: 15000 });
  const codexPid = Number(/AW7PID=(\d+)/.exec(await screen.textContent())[1]);
  started.push([codexPid, 'codex.exe']);
  await expect(badge).toHaveText('작업 중', { timeout: 10000 });
  expect(await invoke('local_tab_agents')).toEqual([
    expect.objectContaining({ program: 'codex', sessionId: codexId, status: 'busy' }),
  ]);
  console.log('PASS a codex process holding a session lock ties the tab to it, in its turn');
  appendFileSync(codexRollout, codexRecord('event_msg', { type: 'task_complete', turn_id: 't1' }));
  await expect(badge).toHaveText('완료', { timeout: 10000 });
  console.log('PASS the turn ending shows done');
  await input.focus();
  await page.keyboard.press('Control+C');
  await expect.poll(() => invoke('local_tab_agents'), { timeout: 10000 }).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(badge).toHaveCount(0, { timeout: 10000 });
  console.log('PASS the codex process ending ties nothing');

  const found = spawnSync('where.exe', ['claude'], { encoding: 'utf8' }).stdout?.split(/\r?\n/)[0];
  if (!found) console.log('WAIT claude is not installed: the real CLI was not tried');
  else {
    await input.focus();
    // Its first screen in this folder, with first-run questions already answered.
    writeFileSync(
      path.join(claude, '.claude.json'),
      JSON.stringify({
        hasCompletedOnboarding: true,
        lastOnboardingVersion: '2.1.337',
        theme: 'dark',
        projects: { [directory.replaceAll(path.sep, '/')]: { hasTrustDialogAccepted: true } },
      }),
    );
    await page.keyboard.type(`Set-Location '${directory}'; claude`);
    await page.keyboard.press('Enter');
    const real = await sessionFile(30000);
    if (!real) {
      console.log('WAIT the real claude wrote no session file at its first screen:');
      console.log((await screen.textContent()).replace(/\s+/g, ' ').slice(0, 600));
    } else {
      started.push([real.pid, 'claude.exe']);
      await expect
        .poll(async () => (await invoke('local_tab_agents'))[0]?.sessionId, { timeout: 10000 })
        .toBe(real.sessionId);
      console.log(`PASS the real claude (${real.pid}) is tied to the tab by its session ID`);
    }
    // Quit at the first screen: nothing was sent to the model.
    await input.focus();
    await page.keyboard.press('Control+C');
    await page.keyboard.press('Control+C');
    await expect.poll(() => invoke('local_tab_agents'), { timeout: 15000 }).toEqual([]);
  }

  await opened.stop();
  opened = undefined;
} finally {
  for (const [pid, image] of started)
    spawnSync('taskkill', ['/F', '/FI', `PID eq ${pid}`, '/FI', `IMAGENAME eq ${image}`], {
      stdio: 'ignore',
      windowsHide: true,
    });
  await opened?.stop({ force: true });
  // WebView2's processes may still hold the profile for a moment after the app has ended.
  rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
