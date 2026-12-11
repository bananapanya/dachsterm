// The agent monitor (AM) in the built app, reading a made-up Claude Code folder on this PC: a
// session of a live process appears, follows its transcript as it grows, shows its subagent and the
// status line's usage, offers a terminal in its folder and its machine's tab, and leaves when the
// process ends. CLAUDE_CONFIG_DIR points the app at that folder, so the user's own sessions are not
// part of the run, and WSLENV hands the same folder to the first running WSL distribution, where a
// second made-up session of a live Linux process gets the same checks in that distribution's tab.
// Without a running distribution those steps are skipped. On both machines the usage status line is
// set up from the session menu and undone again (statusline-setup-check.mjs). A transcript with no
// process is an ended session: its dim row continues it in a new tab in its own folder. The tab's
// shell takes PATH from the system's settings, not from the app, so a stand-in on the app's PATH
// is never found: an installed agent starts at its first screen with the made-up folder, with no
// prompt, and the check ends that process (found by the session ID on its command line) before
// the tab tells its folder. A made-up Codex folder
// (CODEX_HOME) does the same for Codex (AW.7): a session whose writer lock a stand-in process holds
// runs, with its turn, context and usage; a rollout nobody holds is an ended row continued with
// `codex resume`; releasing the lock ends the first. The session messages a second made-up
// session, whose transcript has the message queued, and its subagent reports back: each message
// is told once, by who sent it to whom (AW.9). The light usage reading of the limit alerts has
// both programs' limits (AW.8).
// On a Mac the tabs are its own shell, which reads a made-up folder and finds stand-ins for `claude`
// and `codex` that only wait; the Codex lock's holder is a Node process with the file open.
import { expect } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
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
import { checkStatusLineSetup, startingSettings } from './lib/statusline-setup-check.mjs';

const made = mkdtempSync(path.join(tmpdir(), 'dachsterm-am-'));
// The Mac's temporary folder is a link, and a shell started in it may tell the folder behind it.
const directory = mac ? realpathSync.native(made) : made;
const claude = path.join(directory, 'claude');
const sessionId = randomUUID();
/** The session's working folder: a real one, so a terminal can start in it. */
const work = path.join(directory, 'am-fixture');
mkdirSync(work);
const project = path.join(claude, 'projects', 'E--Work-am-fixture');
const transcript = path.join(project, `${sessionId}.jsonl`);
/** An ended session: a transcript of a folder that still exists, and no process. */
const endedId = randomUUID();
const endedWork = path.join(directory, 'am-ended');
mkdirSync(endedWork);
/** A process that lives until the check ends it, standing in for a Claude Code process. */
const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' });
/** A second session, which the first sends a message to. */
const peerHolder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], {
  stdio: 'ignore',
});
const peerId = randomUUID();
const peerWork = path.join(directory, 'am-peer');
mkdirSync(peerWork);
/** A session's messaging socket, as Claude Code names it in the session file. */
const pipe = (name) => (mac ? `/tmp/cc-socks/${name}.sock` : `\\\\.\\pipe\\LOCAL\\cc-msg-${name}`);
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

const write = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const assistant = (id, input, tool) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: iso(Date.now()),
    gitBranch: 'feat/am-fixture',
    message: {
      id,
      model: 'claude-opus-5-5',
      stop_reason: tool ? 'tool_use' : null,
      usage: {
        input_tokens: input,
        output_tokens: 300,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      content: tool
        ? [{ type: 'tool_use', id: `t-${id}`, name: 'Bash', input: { command: tool } }]
        : [],
    },
  })}\n`;

write(
  path.join(claude, 'sessions', `${holder.pid}.json`),
  JSON.stringify({
    pid: holder.pid,
    sessionId,
    cwd: work,
    startedAt: now,
    status: 'busy',
    version: '2.1.80',
    messagingSocketPath: pipe('am-lead'),
  }),
);
write(
  path.join(claude, 'sessions', `${peerHolder.pid}.json`),
  JSON.stringify({
    pid: peerHolder.pid,
    sessionId: peerId,
    cwd: peerWork,
    startedAt: now + 1,
    status: 'idle',
    version: '2.1.80',
    name: 'am-peer',
    nameSource: 'user',
    messagingSocketPath: pipe('am-peer'),
  }),
);
write(path.join(claude, 'sessions', `${holder.pid}.0123abcd.key`), 'never read');
write(path.join(claude, 'settings.json'), startingSettings);
/** A file of the made-up Claude Code folder, or null. */
const readClaude = (name) => {
  try {
    return readFileSync(path.join(claude, ...name.split('/')), 'utf8');
  } catch {
    return null; // Not there: the check expects null for a file that must be gone.
  }
};
/**
 * Git Bash, which Claude Code runs the status line with when Git is installed: `bin\bash.exe` of
 * the Git folder, which holds git.exe in `cmd\` or, for a portable Git, `mingw64\bin\`.
 */
const gitBash = (() => {
  if (mac) return null;
  const git = spawnSync('where.exe', ['git'], { encoding: 'utf8' }).stdout?.split(/\r?\n/)[0];
  if (!git) return null;
  const up = (p, n) => (n ? up(path.dirname(p), n - 1) : p);
  return (
    [2, 3].map((n) => path.join(up(git, n), 'bin', 'bash.exe')).find((bash) => existsSync(bash)) ??
    null
  );
})();
const runWith = (file, args) => (command, input) => {
  const result = spawnSync(file, [...args, command], { input, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${file} failed: ${result.stderr}`);
  return result.stdout;
};
write(
  transcript,
  `${JSON.stringify({ type: 'user', timestamp: iso(now), message: { role: 'user', content: 'check the monitor' } })}\n` +
    assistant('m1', 40_000, 'npm run typecheck'),
);
// The message both sides recorded, and the subagent's report queued for the session.
const told = 'Merged feat/am-fixture into dev.\nAll checks pass.';
appendFileSync(
  transcript,
  [
    {
      type: 'assistant',
      timestamp: iso(now + 1000),
      message: {
        id: 'm-send',
        model: 'claude-opus-5-5',
        content: [
          {
            type: 'tool_use',
            id: 't-send',
            name: 'SendMessage',
            input: {
              to: `uds:${pipe('am-peer')}`,
              recipient: `uds:${pipe('am-peer')}`,
              recipient_kind: 'session',
              type: 'message',
              content: 'Merged',
              message: told,
              summary: 'Merge is done',
            },
          },
        ],
      },
    },
    {
      type: 'queue-operation',
      operation: 'enqueue',
      timestamp: iso(now + 2000),
      sessionId,
      content: '<agent-message from="a1">\nFound the poll command.\n</agent-message>',
    },
  ]
    .map((line) => `${JSON.stringify(line)}\n`)
    .join(''),
);
write(
  path.join(claude, 'projects', 'E--Work-am-peer', `${peerId}.jsonl`),
  [
    {
      type: 'queue-operation',
      operation: 'enqueue',
      timestamp: iso(now + 1100),
      sessionId: peerId,
      content: `<cross-session-message from="uds:${pipe('am-lead')}" from-name="am-fixture" from-mode="bypass">\n${told}\n</cross-session-message>`,
    },
    {
      type: 'queue-operation',
      operation: 'dequeue',
      timestamp: iso(now + 1200),
      sessionId: peerId,
    },
  ]
    .map((line) => `${JSON.stringify(line)}\n`)
    .join(''),
);
write(
  path.join(claude, 'projects', 'E--Work-am-ended', `${endedId}.jsonl`),
  [
    { type: 'mode', mode: 'normal', sessionId: endedId },
    {
      type: 'user',
      cwd: endedWork,
      gitBranch: 'feat/am-ended',
      timestamp: iso(now - 3_600_000),
      message: { role: 'user', content: 'pick this up later' },
    },
  ]
    .map((line) => `${JSON.stringify(line)}\n`)
    .join(''),
);
write(
  path.join(project, sessionId, 'subagents', 'agent-a1.meta.json'),
  JSON.stringify({ agentType: 'Explore', description: 'find the poll command' }),
);
write(path.join(project, sessionId, 'subagents', 'agent-a1.jsonl'), assistant('s1', 20_000));
write(
  path.join(claude, 'agent-monitor', `${sessionId}.json`),
  JSON.stringify({
    session_id: sessionId,
    rate_limits: { five_hour: { used_percentage: 42, resets_at: Math.floor(now / 1000) + 3600 } },
    context_window: { context_window_size: 200_000 },
  }),
);

// Codex: a running session whose lock a PowerShell process holds as Codex does (LockFileEx; on a Mac
// a Node process has the file open), and an ended one named in the session index.
const codex = path.join(directory, 'codex');
const codexId = randomUUID();
const codexWork = path.join(directory, 'am-codex');
mkdirSync(codexWork);
const codexEndedId = randomUUID();
const codexEndedWork = path.join(directory, 'am-codex-ended');
mkdirSync(codexEndedWork);
const day = new Date(now);
const dayFolder = path.join(
  codex,
  'sessions',
  String(day.getFullYear()),
  String(day.getMonth() + 1).padStart(2, '0'),
  String(day.getDate()).padStart(2, '0'),
);
const rollout = (id) => path.join(dayFolder, `rollout-2026-12-05T10-00-00-${id}.jsonl`);
const record = (type, payload, ms = Date.now()) =>
  `${JSON.stringify({ timestamp: iso(ms), type, payload })}\n`;
const codexMeta = (id, cwd, ms) =>
  record(
    'session_meta',
    { id, timestamp: iso(ms), cwd, originator: 'codex_cli_rs', cli_version: '0.155.1' },
    ms,
  );
const codexRollout = rollout(codexId);
write(
  codexRollout,
  codexMeta(codexId, codexWork, now) +
    record('turn_context', { cwd: codexWork, model: 'gpt-fixture', effort: 'medium' }) +
    record('event_msg', { type: 'task_started', turn_id: 't1' }) +
    record('response_item', {
      type: 'function_call',
      name: 'exec_command',
      arguments: JSON.stringify({ cmd: 'cargo test' }),
      call_id: 'c1',
    }) +
    record('event_msg', {
      type: 'token_count',
      info: {
        last_token_usage: { input_tokens: 67_000, output_tokens: 1_000, total_tokens: 68_000 },
        model_context_window: 272_000,
      },
      rate_limits: {
        primary: {
          used_percent: 41,
          window_minutes: 300,
          resets_at: Math.floor(now / 1000) + 5400,
        },
        secondary: null,
      },
    }),
);
write(
  rollout(codexEndedId),
  codexMeta(codexEndedId, codexEndedWork, now - 7_200_000) +
    record('response_item', {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: 'tidy the start page' }],
    }),
);
write(
  path.join(codex, 'session_index.jsonl'),
  `${JSON.stringify({ id: codexEndedId, thread_name: 'start page', updated_at: iso(now) })}\n`,
);
const codexLock = path.join(codex, 'thread-writer-locks', `${codexId}.lock`);
write(codexLock, '');
write(path.join(codex, 'thread-writer-locks', `${codexEndedId}.lock`), '');
const codexHolder = mac
  ? spawn(
      process.execPath,
      [
        '-e',
        `require('fs').openSync(${JSON.stringify(codexLock)}, 'r+'); console.log('held'); setTimeout(() => {}, 600000)`,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    )
  : spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$f = [IO.File]::Open('${codexLock}', 'Open', 'ReadWrite', 'ReadWrite'); $f.Lock(0, 1); 'held'; Start-Sleep 600`,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
await new Promise((resolve) => codexHolder.stdout.once('data', resolve));

/** The first running distribution other than Docker's, or null. */
const distro =
  (!mac &&
    spawnSync('wsl.exe', ['--list', '--running', '--quiet'], { encoding: 'utf16le' })
      .stdout?.replace(/\0|\r/g, '')
      .split('\n')
      .map((line) => line.trim())
      .find((name) => name && !name.startsWith('docker-desktop'))) ||
  null;
const wsl = (...args) =>
  spawnSync('wsl.exe', ['--distribution', distro, '--exec', ...args], {
    encoding: 'utf8',
  }).stdout.trim();
let wslHolder = null;
let wslWork = null;
if (distro) {
  wslWork = wsl('mktemp', '-d', '/tmp/am-wsl-XXXXXX');
  // A Linux process lives only while its wsl.exe does: the shell tells its PID, then sleeps.
  wslHolder = spawn(
    'wsl.exe',
    ['--distribution', distro, '--exec', 'sh', '-c', 'echo $$; exec sleep 600'],
    {
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  const wslPid = Number(
    await new Promise((resolve) => wslHolder.stdout.once('data', (data) => resolve(String(data)))),
  );
  const wslSession = randomUUID();
  write(
    path.join(claude, 'sessions', `${wslPid}.json`),
    JSON.stringify({
      pid: wslPid,
      sessionId: wslSession,
      cwd: wslWork,
      startedAt: now,
      status: 'busy',
    }),
  );
  write(
    path.join(claude, 'projects', '-tmp-am-wsl', `${wslSession}.jsonl`),
    assistant('w1', 60_000, 'ls'),
  );
}

const bin = path.join(directory, 'bin');
if (mac)
  for (const program of ['claude', 'codex']) {
    write(path.join(bin, program), '#!/bin/sh\nwhile :; do sleep 1; done\n');
    chmodSync(path.join(bin, program), 0o755);
  }

const app = await launchNativeApp({
  directory: path.join(directory, 'app'),
  env: {
    CLAUDE_CONFIG_DIR: claude,
    CODEX_HOME: codex,
    ...cleanShell(directory, bin),
    WSLENV: [process.env.WSLENV, 'CLAUDE_CONFIG_DIR/p'].filter(Boolean).join(':'),
  },
});
const { page } = app;
const summary = page.locator('.agent-monitor .sr-only');
try {
  await page.locator('.toolbar-menu summary', { hasText: '도구' }).click();
  await page.getByRole('button', { name: '에이전트 세션 모니터', exact: true }).click();
  await expect(page.locator('.agent-monitor canvas')).toBeVisible();
  // 40,000 of a 200,000 window from the status line: 20%.
  await expect(summary).toContainText('am-fixture working 20%', { timeout: 15_000 });
  console.log('PASS the live session appears with its context share');

  appendFileSync(transcript, assistant('m2', 100_000, 'cargo test'));
  await expect(summary).toContainText('am-fixture working 50%', { timeout: 15_000 });
  console.log('PASS appended transcript records are read');

  await expect(summary).toContainText('am-fixture → am-peer: Merge is done', { timeout: 15_000 });
  await expect(summary).toContainText(
    'find the poll command → am-fixture: Found the poll command.',
  );
  expect((await summary.innerText()).split('Merge is done').length).toBe(2);
  console.log(
    'PASS a message both sessions recorded is told once, and a subagent report by its task',
  );
  // What the limit alerts read while the monitor does not: the status line copy's 42% and the
  // Codex rollout's 41% of its five-hour window.
  const light = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('agent_monitor_usage'));
  expect(light.usage.fiveHour.usedPercentage).toBe(42);
  expect(light.codexUsage.primary).toMatchObject({ usedPercentage: 41, windowMinutes: 300 });
  console.log("PASS the light usage reading has Claude Code's and Codex's limits apart");

  if (process.env.DACHSTERM_AM_SHOT) await page.screenshot({ path: process.env.DACHSTERM_AM_SHOT });

  // A local shell tab makes this PC's sessions offer its tab and a terminal in their folder.
  const monitorTab = page.getByRole('tab', { name: '에이전트 세션 모니터' });
  const shellTab = mac ? /기본 셸/ : /^Windows PowerShell/;
  const shells = page.getByRole('tab', { name: shellTab });
  await shellRow(page).click();
  await expect(shells).toHaveCount(1);
  const sessionMenu = async (name = 'am-fixture') => {
    await monitorTab.click();
    const names = (await summary.innerText()).split(', ').map((s) => s.split(' ')[0]);
    // Keys sent while the tab is still coming to the front can be lost.
    const screen = page.locator('.agent-monitor [tabindex="0"]').first();
    await expect(page.locator('.agent-monitor canvas')).toBeVisible();
    await screen.focus();
    await expect(screen).toBeFocused();
    await page.waitForTimeout(300);
    await page.keyboard.press('Home');
    for (let i = 0; i < names.indexOf(name); i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+F10');
    return page.getByRole('menu', { name: '세션 메뉴' });
  };
  await (await sessionMenu()).getByRole('menuitem', { name: '이 폴더에서 터미널 열기' }).click();
  await expect(shells).toHaveCount(2);
  /** The shown shell tab's screen, and its folder said on it as `AMPWD:<folder>`. */
  const shell = () =>
    page.getByRole('region', {
      name: mac ? /기본 셸 터미널$/ : 'Windows PowerShell 터미널',
      exact: true,
    });
  const sayLine = mac
    ? 'printf "AMPWD:%s\\n" "$PWD"'
    : 'Write-Output ("AMPWD:" + (Get-Location).Path)';
  const sayFolder = async () => {
    const input = shell().locator('.xterm-helper-textarea');
    await input.focus();
    await input.evaluate((element, line) => {
      const data = new DataTransfer();
      data.setData('text/plain', line);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, sayLine);
    await input.press('Enter');
  };
  /** On a Mac, the stand-ins running with session `id` as `<pid>|<command line>`. */
  const agentProcesses = (id) =>
    spawnSync('/bin/ps', ['-axwwo', 'pid=,command='], { encoding: 'utf8' })
      .stdout.split('\n')
      .filter((line) => line.includes(id) && line.includes(`${bin}/`))
      .map((line) => line.trim().replace(/\s+/, '|'));
  /**
   * Ends the agent the resume line of session `id` started, if one is installed: the processes
   * whose command line holds the ID, with their children. Then the tab tells its folder. Returns
   * those command lines: an agent's own screen can wipe the typed line off the tab.
   */
  const quitAndSayFolder = async (id) => {
    const find = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${id}*' -and $_.Name -ne 'powershell.exe' } | ForEach-Object { "$($_.ProcessId)|$($_.CommandLine)" }`;
    let found = [];
    for (const end = Date.now() + 10_000; Date.now() < end && !found.length;) {
      await page.waitForTimeout(1000);
      found = mac
        ? agentProcesses(id)
        : spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', find], {
            encoding: 'utf8',
            windowsHide: true,
          })
            .stdout.split(/\r?\n/)
            .filter((line) => /^\d+\|/.test(line));
    }
    for (const line of found)
      if (mac) process.kill(Number(line.split('|')[0]), 'SIGKILL');
      else
        spawnSync('taskkill', ['/T', '/F', '/PID', line.split('|')[0]], {
          stdio: 'ignore',
          windowsHide: true,
        });
    await page.waitForTimeout(1000);
    // An agent ended mid-screen leaves bracketed paste on, which Windows PowerShell's line editor
    // does not read: the line is typed instead.
    const input = shell().locator('.xterm-helper-textarea');
    await input.focus();
    await page.keyboard.type(sayLine);
    await input.press('Enter');
    return found.map((line) => line.slice(line.indexOf('|') + 1));
  };
  /** The resume line ran: an agent started with it, or the tab shows it typed. */
  const ran = async (started, screen, line) => {
    if (started.length) expect(started.join('\n')).toContain(line.split(' ').slice(1).join(' '));
    else await expect(screen).toContainText(line, { timeout: 15000 });
  };
  await expect(shell().locator('.xterm-accessibility-tree')).toContainText(/\S/, {
    timeout: 15000,
  });
  await sayFolder();
  await expect(shell().locator('.xterm-accessibility-tree')).toContainText(
    `AMPWD:${realpathSync.native(work)}`,
    { timeout: 15000 },
  );
  console.log('PASS the session menu opens a terminal in the session folder');
  await (await sessionMenu()).getByRole('menuitem', { name: '같은 기계의 탭으로 이동' }).click();
  await expect(page.locator('.agent-monitor canvas')).toBeHidden();
  await expect(page.getByRole('tab', { name: shellTab, selected: true })).toHaveCount(1);
  console.log('PASS the session menu goes to a tab on this PC');

  await expect(summary).toContainText('am-ended ended', { timeout: 15_000 });
  console.log('PASS an ended session of this PC is listed under the table');
  await (await sessionMenu('am-ended')).getByRole('menuitem', { name: '이 세션 이어서' }).click();
  // A tab the app starts an agent in is named by the agent's folder.
  const agentTab = (folder) => page.getByRole('tab', { name: path.basename(folder) });
  await expect(agentTab(endedWork)).toHaveCount(1);
  await expect(shells).toHaveCount(2);
  const resumed = shell().locator('.xterm-accessibility-tree');
  await ran(await quitAndSayFolder(endedId), resumed, `claude --resume ${endedId}`);
  await expect(resumed).toContainText(`AMPWD:${realpathSync.native(endedWork)}`, {
    timeout: 20000,
  });
  console.log('PASS continuing it types claude --resume in a new tab in its folder');

  // 68,000 of Codex's 272,000 window: 25%, in a turn that has started and not ended.
  await monitorTab.click();
  await expect(summary).toContainText('am-codex working 25%', { timeout: 15_000 });
  console.log('PASS a Codex session whose writer lock is held runs, with its turn and context');
  const codexMenu = await sessionMenu('am-codex');
  await expect(codexMenu.getByRole('menuitem', { name: '세션 ID 복사' })).toBeVisible();
  await expect(codexMenu.getByRole('menuitem', { name: /사용 한도 표시/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  console.log('PASS the Codex session menu has no status line setup');
  await expect(summary).toContainText('am-codex-ended ended', { timeout: 15_000 });
  await (
    await sessionMenu('am-codex-ended')
  )
    .getByRole('menuitem', { name: '이 세션 이어서' })
    .click();
  await expect(agentTab(codexEndedWork)).toHaveCount(1);
  await expect(shells).toHaveCount(2);
  const codexResumed = shell().locator('.xterm-accessibility-tree');
  await ran(await quitAndSayFolder(codexEndedId), codexResumed, `codex resume ${codexEndedId}`);
  await expect(codexResumed).toContainText(`AMPWD:${realpathSync.native(codexEndedWork)}`, {
    timeout: 20000,
  });
  console.log('PASS continuing an ended Codex session types codex resume in its folder');
  codexHolder.kill();
  await monitorTab.click();
  await expect(summary).not.toContainText('am-codex working', { timeout: 15_000 });
  console.log('PASS the Codex session leaves when its lock is released');

  await checkStatusLineSetup({
    page,
    label: mac ? 'this Mac' : 'this PC',
    openMenu: () => sessionMenu(),
    read: readClaude,
    script: mac ? 'agent-monitor-statusline.sh' : 'agent-monitor-statusline.ps1',
    runners: mac
      ? { sh: runWith('/bin/sh', ['-c']) }
      : {
          ...(gitBash && { 'Git Bash': runWith(gitBash, ['-c']) }),
          PowerShell: runWith('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command']),
        },
  });

  if (distro) {
    const name = path.posix.basename(wslWork);
    await monitorTab.click();
    // 60,000 of an assumed 200,000 window: 30%.
    await expect(summary).toContainText(`${name} working 30%`, { timeout: 20_000 });
    console.log(`PASS a session in WSL (${distro}) appears`);
    const linuxTabs = page.getByRole('tab', { name: distro });
    await page.locator('.local-targets .local-target').filter({ hasText: distro }).first().click();
    await expect(linuxTabs).toHaveCount(1);
    await (
      await sessionMenu(name)
    )
      .getByRole('menuitem', { name: '이 폴더에서 터미널 열기' })
      .click();
    await expect(linuxTabs).toHaveCount(2);
    const linux = page.getByRole('region', { name: `${distro} 터미널`, exact: true });
    const tree = linux.locator('.xterm-accessibility-tree');
    await expect(tree).toContainText(wslWork, { timeout: 15000 });
    const linuxInput = linux.locator('.xterm-helper-textarea');
    await linuxInput.focus();
    await linuxInput.evaluate((element) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'printf "AMPWD:%s\\n" "$PWD"');
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await linuxInput.press('Enter');
    await expect(tree).toContainText(`AMPWD:${wslWork}`, { timeout: 15000 });
    console.log('PASS the WSL session menu opens a terminal in its folder in that distribution');
    await (
      await sessionMenu(name)
    )
      .getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })
      .click();
    await expect(page.getByRole('tab', { name: distro, selected: true })).toHaveCount(1);
    console.log('PASS the WSL session menu goes to a tab of that distribution');
    // The distribution reads the same folder through WSLENV, so its settings.json is the one this
    // PC's setup has just put back.
    await checkStatusLineSetup({
      page,
      label: `WSL (${distro})`,
      openMenu: () => sessionMenu(name),
      read: readClaude,
      script: 'agent-monitor-statusline.sh',
      runners: {
        sh: runWith('wsl.exe', ['--distribution', distro, '--exec', 'sh', '-c']),
      },
    });
    wslHolder.kill();
    await monitorTab.click();
    await expect(summary).not.toContainText(name, { timeout: 15_000 });
    console.log('PASS the WSL session leaves when its process ends');
  } else console.log('SKIP WSL steps: no running distribution');

  holder.kill();
  peerHolder.kill();
  await monitorTab.click();
  await expect(summary).not.toContainText('am-fixture', { timeout: 15_000 });
  console.log('PASS the session leaves when its process ends');
} finally {
  holder.kill();
  peerHolder.kill();
  codexHolder.kill();
  wslHolder?.kill();
  if (wslWork) wsl('rmdir', wslWork);
  await app.stop();
  // A shell the app started in the folder can hold it for a moment after the app closes.
  rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
