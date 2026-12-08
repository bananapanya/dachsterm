// The agent channel (AW.10) in the built app. A Command Prompt tab (the Mac's zsh) starts Codex and
// then Claude Code from its menu with "join the agent channel" checked; the app types each start
// line with the channel's options, and the token reaches the agent only through the tab's
// environment. Claude Code finds Codex with `peers` and sends it 'ping'; Codex reads it with
// `inbox`. The receiving tab, the activity list and the agent monitor must show the message, no
// screen may show a token, and closing the tabs must leave the channel and close its port.
//
// By default `claude` and `codex` are stand-ins (lib/mcp-standin.mjs) that speak MCP over HTTP
// as the CLIs do, put in the work folder, where Command Prompt finds them first. With `--real` they are the installed, logged-in
// CLIs, run once each without their own screen (`claude -p`, `codex exec`) with the options the
// app typed: two short turns of the user's accounts. `DACHSTERM_CODEX_MODEL` picks Codex's model
// for an account that refuses the default one. Both run in a made-up folder under the temporary
// folder; nothing in the user's settings is read or changed.
//
// `--wsl` starts Codex from a WSL tab instead, where it joins through the app's relay
// (`dachsterm.exe mcp-relay <port>` run through WSL interop, with the token only in the variable
// `wsl.exe` was started with). The line the app typed is run again in that tab with the stand-in
// (with node of the distribution) in front of it; it reads 'ping' from its inbox and sends 'pong'
// back. Claude Code stays in Command Prompt.
//
// On a Mac only the default run is there. zsh reads a made-up folder that puts the stand-ins first,
// and the app's data folder has a space in its path, as `Application Support` has.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanShell, mac, shellRow } from './lib/local-shell.mjs';
import { launchNativeApp } from './lib/native-app.mjs';
import { chooseTabMenu } from './native-workspace.mjs';

const real = process.argv.includes('--real');
const wsl = process.argv.includes('--wsl');
if (mac && (real || wsl)) throw new Error('--real and --wsl run on Windows only.');
if (real && wsl) throw new Error('--real and --wsl are separate runs.');

// Run from inside a Claude Code session, the app would hand its markers to the `claude` it starts.
for (const key of Object.keys(process.env))
  if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_')) delete process.env[key];
// An agent's shell may set this, which stops Command Prompt from looking in its folder first.
delete process.env.NoDefaultCurrentDirectoryInExePath;

const made = mkdtempSync(path.join(tmpdir(), 'dachsterm-agent-channel-'));
const directory = mac ? realpathSync.native(made) : made;
const data = mac ? path.join(directory, 'Application Support') : directory;
mkdirSync(data, { recursive: true });
const work = path.join(directory, 'work');
// Command Prompt looks in the folder it is in before PATH, which the app's shells take from the
// system's settings rather than from the app.
const bin = mac ? path.join(directory, 'bin') : work;
mkdirSync(work);
mkdirSync(bin, { recursive: true });
const shellEnv = cleanShell(directory, bin);
/** Codex waits for this file, so it reads its inbox once the message is there. */
const go = path.join(directory, 'go');
const where = (name) =>
  spawnSync('where.exe', [`${name}.exe`], { encoding: 'utf8' }).stdout?.split(/\r?\n/)[0] || null;

if (real) {
  const claude = where('claude');
  const codex = where('codex');
  if (!claude || !codex) {
    console.log('WAIT claude or codex is not installed: nothing was checked');
    process.exit(0);
  }
  const model = process.env.DACHSTERM_CODEX_MODEL;
  writeFileSync(
    path.join(bin, 'claude.cmd'),
    `@"${claude}" %* --model haiku --allowedTools mcp__dachsterm__peers mcp__dachsterm__send ` +
      `-p "dachsterm 도구 peers로 상대를 찾아 send로 'ping'을 보내"\r\n`,
  );
  writeFileSync(
    path.join(bin, 'codex.cmd'),
    `@echo off\r\n:wait\r\nif not exist "${go}" (ping -n 2 127.0.0.1 >nul & goto wait)\r\n` +
      `"${codex}" %* exec --skip-git-repo-check -c model_reasoning_effort=low` +
      `${model ? ` -m ${model}` : ''} ` +
      `"inbox를 읽고 받은 내용을 한 줄로 말해"\r\n`,
  );
} else {
  const standin = fileURLToPath(new URL('./lib/mcp-standin.mjs', import.meta.url));
  for (const program of ['claude', 'codex'])
    if (mac)
      writeFileSync(
        path.join(bin, program),
        `#!/bin/sh\nexec '${process.execPath}' '${standin}' ${program} "$@"\n`,
        { mode: 0o755 },
      );
    else
      writeFileSync(
        path.join(bin, `${program}.cmd`),
        `@"${process.execPath}" "${standin}" ${program} %*\r\n`,
      );
}

/** The first WSL distribution with `node`, and a scratch folder of its own, or null. */
function wslPlace() {
  const list = spawnSync('wsl.exe', ['-l', '-q'], { encoding: 'utf16le', windowsHide: true });
  for (const name of (list.stdout ?? '').split(/\r?\n/).map((n) => n.replace(/\0/g, '').trim())) {
    if (!name || name.startsWith('docker-desktop')) continue;
    const run = (...command) =>
      spawnSync('wsl.exe', ['-d', name, '--', ...command], { encoding: 'utf8', windowsHide: true });
    if (run('sh', '-c', 'command -v node').status !== 0) continue;
    return { name, folder: run('mktemp', '-d').stdout.trim(), run };
  }
  return null;
}
const distribution = wsl ? wslPlace() : null;
if (wsl && !distribution) {
  console.log('WAIT no WSL distribution has node: nothing was checked');
  rmSync(directory, { recursive: true, force: true });
  process.exit(0);
}
/** The stand-in as the distribution reaches it. `wsl.exe` drops backslashes from arguments. */
const standinFile = fileURLToPath(new URL('./lib/mcp-standin.mjs', import.meta.url));
const wslStandin =
  distribution &&
  distribution.run('wslpath', '-u', standinFile.replaceAll(path.sep, '/')).stdout.trim();

let pinned = 0;
/** The pane `open` adds, pinned by a mark of its own. */
async function newPane(page, open) {
  await page.evaluate(() =>
    document.querySelectorAll('section').forEach((pane) => (pane.dataset.old = 'yes')),
  );
  await open();
  const fresh = page.locator('section:not([data-old])', { has: page.locator('.xterm') });
  await expect(fresh).toHaveCount(1, { timeout: 20000 });
  const mark = `c${++pinned}`;
  await fresh.evaluate((pane, mark) => (pane.dataset.pinned = mark), mark);
  return page.locator(`[data-pinned="${mark}"]`);
}

/** Starts an agent from a tab's menu in the work folder, joining the channel. */
async function startJoined(page, shell, title, folder = work) {
  return newPane(page, async () => {
    await chooseTabMenu(page, `같은 경로에서 ${title}`, shell);
    const dialog = page.getByRole('dialog', { name: `${title} 시작`, exact: true });
    await dialog.getByRole('textbox', { name: '폴더' }).fill(folder);
    await dialog.getByLabel('시작 방식').selectOption('new');
    await dialog.getByRole('checkbox', { name: '에이전트 채널 참여' }).check();
    await dialog.getByRole('button', { name: '시작', exact: true }).click();
  });
}

const screen = (pane) => pane.locator('.xterm-accessibility-tree');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let opened;
/** What the screens and the channel show, printed when a step fails. */
let explain = async () => {};
try {
  opened = await launchNativeApp({ directory: data, env: shellEnv });
  const { page } = opened;
  const state = () => page.evaluate(() => window.__TAURI_INTERNALS__.invoke('agent_channel_state'));

  const button = shellRow(page, '명령 프롬프트');
  const shell = await newPane(page, () => button.click());
  await expect(screen(shell)).toHaveText(/\S/, { timeout: 20000 });

  const panes = [shell];
  explain = async () => {
    console.log(JSON.stringify(await state().catch((e) => String(e)), null, 1));
    for (const pane of panes)
      console.log(`--- screen
${(await screen(pane).textContent()).replace(/\s+/g, ' ')}`);
  };
  let codex, claude;
  if (wsl) {
    // Claude Code first, while Command Prompt is the tab in front; it waits for a peer.
    claude = await startJoined(page, shell, 'Claude Code');
    panes.push(claude);
    await expect.poll(async () => (await state()).members.length, { timeout: 20000 }).toBe(1);
    const title = `${distribution.name} 새 터미널 열기`;
    const linux = await newPane(page, () =>
      page.locator('.local-targets').getByTitle(title).click(),
    );
    await expect(screen(linux)).toHaveText(/[$#]/, { timeout: 20000 });
    panes.push(linux);
    codex = await startJoined(page, linux, 'Codex', distribution.folder);
    panes.push(codex);
    await expect.poll(async () => (await state()).members.length, { timeout: 20000 }).toBe(2);
    // A Linux shell looks for `codex` only on its PATH, where the stand-in is not. Whatever the
    // app's line started is stopped, and the same line runs again with the stand-in in front, in
    // the same tab: the shell, and the `wsl.exe` holding the token, are the ones the app started.
    await expect(screen(codex)).toContainText('mcp-relay', { timeout: 20000 });
    await sleep(3000);
    const input = codex.locator('.xterm-helper-textarea');
    await input.focus();
    await page.keyboard.press('Control+C');
    await sleep(500);
    await page.keyboard.type(`eval "node '${wslStandin}' $(fc -ln -1)"`);
    await page.keyboard.press('Enter');
  } else {
    codex = await startJoined(page, shell, 'Codex');
    panes.push(codex);
    await expect.poll(async () => (await state()).members.length, { timeout: 20000 }).toBe(1);
    claude = await startJoined(page, shell, 'Claude Code');
    panes.push(claude);
    await expect.poll(async () => (await state()).members.length, { timeout: 20000 }).toBe(2);
  }
  const { port } = await state();
  expect(port).toBeGreaterThan(0);
  console.log(`PASS both agents joined from the start window; the channel listens on ${port}`);

  // Claude Code connects, finds Codex and sends.
  await expect
    .poll(async () => (await state()).messages.length, { timeout: real ? 120000 : 30000 })
    .toBe(1);
  const after = await state();
  const [message] = after.messages;
  expect(message.summary).toMatch(/ping/);
  const sender = after.members.find((m) => m.program === 'claude');
  const receiver = after.members.find((m) => m.program === 'codex');
  const connected = expect.arrayContaining(['initialize', 'tools/list', 'tools/call']);
  expect(sender.methods).toEqual(connected);
  expect(message.from.name).toBe(sender.name);
  expect(message.to.name).toBe(receiver.name);
  console.log(
    `PASS ${real ? 'the real claude' : 'the claude stand-in'} connected (initialize, tools/list) ` +
      `and sent '${message.summary}' to ${receiver.name}`,
  );

  // The receiving tab, the activity list and the agent monitor show it; no text of the message
  // beyond its first line, and no token anywhere on screen.
  await expect(
    page.locator('.session-tab .program-status[title*="에이전트 채널 메시지"]'),
  ).toHaveCount(1, { timeout: 10000 });
  console.log('PASS the receiving tab shows the waiting message');
  await page.locator('.activity-toggle').click();
  const activity = page.locator('.activity-popover');
  await expect(activity).toContainText(`${receiver.name} — 에이전트 채널 메시지`);
  await expect(activity).toContainText(`${sender.name} → ${receiver.name}`);
  await expect(activity).not.toContainText('from the claude stand-in');
  await page.keyboard.press('Escape');
  console.log('PASS the activity list has who wrote to whom, without the message');
  await page.locator('.toolbar-menu summary', { hasText: '도구' }).click();
  await page.getByRole('button', { name: '에이전트 세션 모니터', exact: true }).click();
  await expect(page.locator('.agent-monitor .sr-only')).toContainText(
    `${sender.name} → ${receiver.name}`,
    { timeout: 15000 },
  );
  console.log("PASS the agent monitor's messages include the channel's");

  // Codex reads its inbox.
  writeFileSync(go, '');
  await expect
    .poll(async () => (await state()).members.find((m) => m.program === 'codex').methods, {
      timeout: real ? 180000 : 30000,
    })
    .toEqual(connected);
  await expect(screen(codex)).toContainText(real ? /ping/i : 'inbox: ping (marked', {
    timeout: real ? 180000 : 30000,
  });
  // With --wsl Claude Code's tab is behind the others, and its screen is not read; the channel's
  // own message list shows what it sent.
  if (!real && !wsl) await expect(screen(claude)).toContainText('sent to');
  console.log(`PASS ${real ? 'the real codex' : 'the codex stand-in'} read 'ping' from its inbox`);
  if (wsl) {
    await expect(screen(codex)).toContainText('connected: stdio');
    await expect
      .poll(async () => (await state()).messages.map((m) => m.summary), { timeout: 30000 })
      .toEqual([expect.stringMatching(/ping/), expect.stringMatching(/pong/)]);
    const answer = (await state()).messages[1];
    expect([answer.from.name, answer.to.name]).toEqual([receiver.name, sender.name]);
    console.log("PASS through the WSL relay the codex stand-in sent 'pong' back");
  }
  for (const pane of panes) expect(await screen(pane).textContent()).not.toMatch(/[0-9a-f]{64}/);
  console.log('PASS no screen shows a token');

  // Closing a tab leaves the channel; with no one left the port closes.
  panes.length = 1;
  const close = async (member) => {
    const tab = page.locator(`[data-tab-key="session:${member.tab}"]`);
    await tab.click();
    await tab.click({ button: 'right' });
    await page
      .getByRole('menu', { name: '탭 메뉴' })
      .getByRole('menuitem', { name: '탭 닫기', exact: true })
      .click();
    await expect(tab).toHaveCount(0);
  };
  await close(receiver);
  await expect.poll(async () => (await state()).members.length, { timeout: 15000 }).toBe(1);
  await close(sender);
  await expect.poll(async () => (await state()).port, { timeout: 15000 }).toBeNull();
  console.log('PASS closed tabs leave the channel, and its port closes with the last');

  if (mac) {
    const kept = () =>
      readdirSync(path.join(data, 'agent-channel')).filter((name) => name.startsWith('mcp-'));
    await expect.poll(kept, { timeout: 15000 }).toEqual([]);
    console.log("PASS closed tabs leave no configuration file in the app's data");
  }
  await opened.stop();
  opened = undefined;
  if (mac) {
    const history = path.join(shellEnv.ZDOTDIR, '.zsh_history');
    const typed = existsSync(history) ? readFileSync(history, 'utf8') : '';
    expect(typed).toMatch(/--mcp-config/);
    expect(typed).not.toMatch(/[0-9a-f]{64}/);
    console.log("PASS the shell's history has the start lines and no token");
  }
} catch (error) {
  await explain().catch(() => {});
  throw error;
} finally {
  await opened?.stop({ force: true });
  distribution?.run('rm', '-rf', distribution.folder);
  // WebView2's processes may still hold the profile for a moment after the app has ended.
  rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
