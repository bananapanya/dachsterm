// The agent status hooks (AW.1) in the built app, with the installed Claude Code. Claude Code reads a made-up folder (CLAUDE_CONFIG_DIR, which the app's shells inherit), so the user's own
// settings are never read or written. No prompt is sent: each `claude` is quit at its first screen,
// where its `SessionStart` hook has already run.
//
// 1. Setting up on this PC from a tab's menu adds the hooks beside a hook of the user's, and the
//    `claude` typed by hand in a Windows PowerShell tab then reports its session ID to the tab.
//    On a Mac the tab is its own zsh, with a made-up folder for the user's startup files.
// 2. The installed hook commands, run the way Claude Code runs them there, print the reports.
// 3. The settings list removal leaves only the user's hook.
// 4. The agent start of the tab menu gives `claude` the hooks as `--settings` (nothing installed),
//    in Windows PowerShell, Command Prompt, and Git Bash started inside Command Prompt; on a Mac in
//    zsh and in the system's bash 3.2 started inside zsh, with a space in the app's data folder.
// 5. With a WSL distribution that has `claude`, the same start in its tab gives the hooks inline,
//    quoted for its shell. WSLENV hands it the made-up folder too, and the work folder is the
//    distribution's own, under /tmp.
//
// The reports are read from the terminal output the page receives, before the terminal parses it.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanShell, mac, shellRow } from './lib/local-shell.mjs';
import { launchNativeApp } from './lib/native-app.mjs';
import { chooseTabMenu, openTerminalSettings } from './native-workspace.mjs';

const found = spawnSync(mac ? '/usr/bin/which' : 'where.exe', ['claude'], {
  encoding: 'utf8',
}).stdout?.split(/\r?\n/)[0];
if (!found) {
  console.log('WAIT claude is not installed: nothing was checked');
  process.exit(0);
}

const made = mkdtempSync(path.join(tmpdir(), 'dachsterm-agent-hooks-'));
// The Mac's temporary folder is a link, and Claude Code trusts a folder by the one behind it.
const directory = mac ? realpathSync.native(made) : made;
/** The app's data: under a folder with a space on a Mac, as `Application Support` is. */
const data = mac ? path.join(directory, 'Application Support') : directory;
mkdirSync(data, { recursive: true });
// Run from inside a Claude Code session, the app would hand its markers to the `claude` it starts.
if (mac)
  for (const key of Object.keys(process.env))
    if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_')) delete process.env[key];
const config = path.join(directory, 'claude');
const work = path.join(directory, 'work');
mkdirSync(config);
mkdirSync(work);
const settingsFile = path.join(config, 'settings.json');
const launchFile = path.join(data, 'agent-hooks', 'claude-status-hooks.json');
const userHook = { type: 'command', command: 'echo mine' };
writeFileSync(
  settingsFile,
  `${JSON.stringify({ hooks: { Stop: [{ hooks: [userHook] }] } }, null, 2)}\n`,
);
/** The first WSL distribution with `claude` on its login shell's PATH, or null. */
function wslWithClaude() {
  if (mac) return null;
  const list = spawnSync('wsl.exe', ['-l', '-q'], { encoding: 'utf16le', windowsHide: true });
  for (const name of (list.stdout ?? '').split(/\r?\n/).map((n) => n.replace(/\0/g, '').trim())) {
    if (!name || name.startsWith('docker-desktop')) continue;
    const has = spawnSync('wsl.exe', ['-d', name, '--', 'bash', '-lc', 'command -v claude'], {
      windowsHide: true,
    });
    if (has.status === 0) return name;
  }
  return null;
}
const wsl = wslWithClaude();
// A folder inside the distribution: its own files, so the folder check of the start finds it.
const linuxWork = `/tmp/${path.basename(directory)}`;
if (wsl) spawnSync('wsl.exe', ['-d', wsl, '--', 'mkdir', '-p', linuxWork], { windowsHide: true });
// The first screen in the work folders, with the first-run questions already answered.
writeFileSync(
  path.join(config, '.claude.json'),
  JSON.stringify({
    hasCompletedOnboarding: true,
    lastOnboardingVersion: '2.1.337',
    theme: 'dark',
    projects: {
      [work.replaceAll(path.sep, '/')]: { hasTrustDialogAccepted: true },
      [linuxWork]: { hasTrustDialogAccepted: true },
    },
  }),
);
const uuid = /^DachsTerm;agent;session;claude;[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const firstShell = mac ? 'zsh' : 'Windows PowerShell';
let opened;
/** Each OSC 777 report the page receives from any terminal, in order. */
async function watchReports(page) {
  await page.evaluate(() => {
    // The IPC functions cannot be replaced, but the map of callbacks a terminal's channel adds
    // itself to can.
    const callbacks = window.__TAURI_INTERNALS__.callbacks;
    const set = callbacks.set.bind(callbacks);
    const decoder = new TextDecoder('latin1');
    window.__reports = [];
    callbacks.set = (id, callback) =>
      set(id, (raw) => {
        const message = raw?.message;
        // Long output comes as raw bytes after the frame's eight-byte number.
        const bytes =
          message instanceof ArrayBuffer
            ? new Uint8Array(message, 8)
            : message?.type === 'data'
              ? message.bytes
              : null;
        if (bytes)
          for (const match of decoder
            .decode(Uint8Array.from(bytes))
            // eslint-disable-next-line no-control-regex -- the sequence's own control characters.
            .matchAll(/\x1b\]777;(DachsTerm;[^\x07\x1b]*)/g))
            window.__reports.push(match[1]);
        return callback(raw);
      });
  });
}
const reports = (page) => page.evaluate(() => window.__reports.splice(0));

/** Waits for the session report of a `claude` started in `pane`, then quits it unanswered. */
async function sessionReported(page, pane, what) {
  const screen = pane.locator('.xterm-accessibility-tree');
  let all = [];
  try {
    await expect
      .poll(
        async () => {
          all.push(...(await reports(page)));
          return all.some((r) => uuid.test(r));
        },
        { timeout: 45000 },
      )
      .toBe(true);
  } catch (error) {
    console.error(`${what}: no session report. The terminal shows:`);
    console.error((await screen.textContent()).replace(/\s+/g, ' ').slice(-1200));
    throw error;
  } finally {
    await pane.locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Control+C');
    await page.keyboard.press('Control+C');
  }
  console.log(`PASS ${what}: ${all.find((r) => uuid.test(r))}`);
}

/**
 * The pane `open` adds, pinned by a mark of its own: a position or `.last()` would move as later
 * tabs open and a started agent's tab closes.
 */
let pinned = 0;
async function newPane(page, name, open) {
  await page.evaluate(() =>
    document.querySelectorAll('section').forEach((pane) => (pane.dataset.old = 'yes')),
  );
  await open();
  const fresh = page.locator('section:not([data-old])', {
    has: page.locator('.xterm'),
  });
  await expect(fresh).toHaveCount(1, { timeout: 20000 });
  await expect(fresh).toHaveAttribute('aria-label', mac ? /기본 셸 터미널$/ : `${name} 터미널`);
  const mark = `p${++pinned}`;
  await fresh.evaluate((pane, mark) => (pane.dataset.pinned = mark), mark);
  return page.locator(`[data-pinned="${mark}"]`);
}

async function openShell(page, title, name) {
  const pane = await newPane(page, name, () =>
    (title === wsl
      ? page.locator('.local-targets').getByTitle(`${title} 새 터미널 열기`)
      : shellRow(page, title)
    ).click(),
  );
  await expect(pane.locator('.xterm-accessibility-tree')).toHaveText(/\S/, { timeout: 20000 });
  return pane;
}

async function typeLine(page, pane, line) {
  await pane.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

/**
 * Starts Claude Code from a tab's menu in a folder and returns the new tab's pane. With `typed`,
 * the line typed at the prompt must still be on screen: the first screen may have replaced it.
 */
async function startFromMenu(page, pane, name, { folder = work, typed = true } = {}) {
  await reports(page);
  const started = await newPane(page, name, async () => {
    await chooseTabMenu(page, '같은 경로에서 Claude Code', pane);
    const dialog = page.getByRole('dialog', { name: 'Claude Code 시작', exact: true });
    await dialog.getByRole('textbox', { name: '폴더' }).fill(folder);
    await dialog.getByLabel('시작 방식').selectOption('new');
    await expect(dialog).toContainText('--settings');
    await dialog.getByRole('button', { name: '시작', exact: true }).click();
  });
  // The line typed at the prompt names the app's hooks.
  if (typed)
    await expect(started.locator('.xterm-accessibility-tree')).toContainText('--settings', {
      timeout: 20000,
    });
  return started;
}

/**
 * Runs a hook command as Claude Code on Windows runs one that names `"shell": "powershell"`, and on
 * a Mac as it runs one that names no shell, with the input on standard input.
 */
function runHook(command, event) {
  const input = JSON.stringify({
    session_id: '0b5c5d55-2f86-4a39-9c39-3b1f6b2b7d11',
    hook_event_name: event,
    cwd: work,
    agent_id: 'agent-1',
    agent_type: 'Explore',
  });
  const powershell = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
  const run = spawnSync(
    mac ? '/bin/sh' : 'powershell.exe',
    [...(mac ? ['-c'] : powershell), command],
    { input, encoding: 'utf8', windowsHide: true },
  );
  expect(run.status).toBe(0);
  return JSON.parse(run.stdout).terminalSequence;
}

try {
  opened = await launchNativeApp({
    directory: data,
    env: {
      CLAUDE_CONFIG_DIR: config,
      WSLENV: 'CLAUDE_CONFIG_DIR/p',
      ...(mac && { ...cleanShell(directory, path.dirname(found)), DISABLE_AUTOUPDATER: '1' }),
    },
  });
  const { page } = opened;
  await watchReports(page);
  const powershell = await openShell(page, 'Windows PowerShell', 'Windows PowerShell');

  // 1. Set up on this PC from the tab's menu.
  await chooseTabMenu(page, '에이전트 상태 표시 설정', powershell);
  let dialog = page.getByRole('dialog', { name: '에이전트 상태 표시 설정', exact: true });
  await expect(dialog).toContainText('기계: 이 PC');
  await expect(dialog).toContainText('지금 설정되어 있지 않습니다.');
  await expect(dialog).toContainText(settingsFile);
  await dialog.getByRole('button', { name: '설정', exact: true }).click();
  await expect(dialog).toContainText('설정했습니다.');
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  const installed = JSON.parse(readFileSync(settingsFile, 'utf8'));
  expect(installed.hooks.Stop[0].hooks[0]).toEqual(userHook);
  expect(installed.hooks.Stop[1].hooks[0]).toMatchObject({
    command: expect.stringMatching(/#dachsterm-status-hook$/),
    ...(!mac && { shell: 'powershell' }),
  });
  if (mac) expect(installed.hooks.Stop[1].hooks[0]).not.toHaveProperty('shell');
  expect(Object.keys(installed.hooks)).toContain('SessionStart');
  expect(existsSync(`${settingsFile}.dachsterm-backup`)).toBe(true);
  console.log('PASS the tab menu sets the hooks up beside the user hook, after a backup');

  await reports(page);
  await typeLine(
    page,
    powershell,
    mac ? `cd '${work}' && claude` : `Set-Location '${work}'; claude`,
  );
  await sessionReported(page, powershell, `a claude typed in ${firstShell}, set-up hooks`);

  // 2. The installed commands, run as Claude Code runs them.
  const commandOf = (event) => installed.hooks[event].at(-1).hooks[0].command;
  for (const [event, report] of [
    ['UserPromptSubmit', 'status;working'],
    ['PermissionRequest', 'status;blocked'],
    ['Stop', 'status;done'],
    ['StopFailure', 'status;error'],
    ['SubagentStart', 'agent;start;agent-1;Explore'],
  ])
    expect(runHook(commandOf(event), event)).toBe(`\x1b]777;DachsTerm;${report}\x07`);
  console.log('PASS the installed commands print working, blocked, done, error and a subagent');

  // 3. Remove them from the settings list.
  const settings = await openTerminalSettings(page);
  const list = settings.getByRole('list', { name: '에이전트 상태 훅을 설정한 기계' });
  // A WSL distribution reads the same made-up folder through WSLENV, and lists the PowerShell
  // hooks there as another version's; this PC's row is the one checked.
  const local = list.getByRole('listitem').filter({ hasText: /^이 PC/ });
  await expect(local).toHaveCount(1, { timeout: 15000 });
  await expect(local).not.toContainText('이전 버전');
  await local.getByRole('button', { name: '해제', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '에이전트 상태 표시 설정', exact: true });
  await expect(dialog).toContainText('지금 설정되어 있습니다.');
  await dialog.getByRole('button', { name: '해제', exact: true }).click();
  await expect(dialog).toContainText('해제했습니다.');
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(settings.getByText('설정한 기계가 없습니다.')).toBeVisible({ timeout: 15000 });
  expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toEqual({
    hooks: { Stop: [{ hooks: [userHook] }] },
  });
  await settings.getByRole('button', { name: '대화상자 닫기' }).click();
  console.log('PASS the settings list removes only the app hooks');

  // 4. The app's own start, with nothing installed.
  let started = await startFromMenu(page, powershell, 'Windows PowerShell');
  expect(existsSync(launchFile)).toBe(true);
  if (mac) {
    // The line is longer than a row, and the space in the path may fall at a row's end.
    const flat = (text) => text.replace(/\s+/g, '');
    const screen = started.locator('.xterm-accessibility-tree');
    await expect.poll(async () => flat(await screen.textContent())).toContain(flat(launchFile));
  } else await expect(started.locator('.xterm-accessibility-tree')).toContainText(launchFile);
  await sessionReported(page, started, `the tab menu start in ${firstShell} (--settings)`);

  if (mac) {
    const shell = await openShell(page, 'zsh', 'zsh');
    await typeLine(page, shell, 'HISTFILE= /bin/bash --noprofile --norc');
    await expect(shell.locator('.xterm-accessibility-tree')).toContainText('bash-3.2$', {
      timeout: 20000,
    });
    await reports(page);
    await typeLine(page, shell, `cd '${work}' && claude --settings '${launchFile}'`);
    await sessionReported(page, shell, "a claude typed in the Mac's bash 3.2, same hooks file");
  } else {
    const cmd = await openShell(page, '명령 프롬프트', '명령 프롬프트');
    started = await startFromMenu(page, cmd, '명령 프롬프트');
    await sessionReported(page, started, 'the tab menu start in Command Prompt (--settings)');

    // Git's bash.exe, beside git.exe or one folder up from Git\cmd.
    const git = spawnSync('where.exe', ['git'], { encoding: 'utf8' }).stdout?.split(/\r?\n/)[0];
    const bash = git && path.join(path.dirname(path.dirname(git)), 'bin', 'bash.exe');
    if (!bash || !existsSync(bash)) console.log('WAIT Git Bash is not installed: not tried');
    else {
      const shell = await openShell(page, '명령 프롬프트', '명령 프롬프트');
      await typeLine(page, shell, `"${bash}" --login -i`);
      await expect(shell.locator('.xterm-accessibility-tree')).toContainText('$', {
        timeout: 20000,
      });
      await reports(page);
      const hooks = launchFile.replaceAll('\\', '/');
      await typeLine(
        page,
        shell,
        `cd '${work.replaceAll('\\', '/')}' && claude --settings '${hooks}'`,
      );
      await sessionReported(page, shell, 'a claude typed in Git Bash with the same hooks file');
    }
  }

  if (mac) console.log('SKIP Command Prompt, Git Bash and WSL: not on a Mac');
  else if (!wsl) console.log('WAIT no WSL distribution has claude: not tried');
  else {
    const shell = await openShell(page, wsl, wsl);
    // Nothing is set up any more, and the app's file is a Windows path the distribution cannot
    // read, so a report proves the hooks went inline.
    started = await startFromMenu(page, shell, wsl, { folder: linuxWork, typed: false });
    await sessionReported(page, started, `the tab menu start in WSL ${wsl} (inline --settings)`);
  }
  await opened.stop();
  opened = undefined;
} finally {
  await opened?.stop({ force: true });
  if (wsl) spawnSync('wsl.exe', ['-d', wsl, '--', 'rm', '-rf', linuxWork], { windowsHide: true });
  rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
