// The agent channel (AW.10) through an SSH tab, against the Docker OpenSSH fixture. A Claude Code
// start from the server tab's menu joins the channel: the app forwards a port on the server to the
// channel and leaves the token in `~/.dachsterm/mcp-<id>` (0600), which the typed line reads into
// the agent's environment. On the server `claude` is a Python stand-in that speaks MCP over HTTP
// as the CLI does (the fixture has no Claude Code and no login); it sends 'ping' through the
// forward to a Codex stand-in in a Command Prompt tab on this PC (the Mac's zsh, which reads a
// made-up folder that puts the stand-in first), which reads it with `inbox`.
// Closing the server tab leaves the channel and removes the token file.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanShell, mac, shellRow } from './lib/local-shell.mjs';
import { launchNativeApp } from './lib/native-app.mjs';
import { chooseTabMenu, openNewConnectionForm } from './native-workspace.mjs';

// An agent's shell may set this, which stops Command Prompt from looking in its folder first.
delete process.env.NoDefaultCurrentDirectoryInExePath;

const container = `dachsterm-channel-ssh-${randomUUID()}`;
const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-channel-ssh-'));
const work = path.join(directory, 'work');
mkdirSync(work);
const standin = fileURLToPath(new URL('./lib/mcp-standin.mjs', import.meta.url));
if (mac)
  writeFileSync(
    path.join(work, 'codex'),
    `#!/bin/sh\nexec '${process.execPath}' '${standin}' codex "$@"\n`,
    { mode: 0o755 },
  );
else
  writeFileSync(path.join(work, 'codex.cmd'), `@"${process.execPath}" "${standin}" codex %*\r\n`);

/** `claude` on the server: reads the --mcp-config JSON, finds a peer and sends it 'ping'. */
const serverClaude = String.raw`#!/usr/bin/python3
import json, os, re, sys, time, urllib.request
args = sys.argv[1:]
entry = json.loads(args[args.index('--mcp-config') + 1])['mcpServers']['dachsterm']
auth = re.sub(r'\$\{(\w+)\}', lambda m: os.environ.get(m.group(1), ''), entry['headers']['Authorization'])
session = None
def rpc(method, params, notify=False):
    global session
    body = {'jsonrpc': '2.0', 'method': method, 'params': params}
    if not notify: body['id'] = 1
    headers = {'Authorization': auth, 'Content-Type': 'application/json',
               'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18'}
    if session: headers['Mcp-Session-Id'] = session
    with urllib.request.urlopen(urllib.request.Request(entry['url'], json.dumps(body).encode(), headers)) as r:
        session = session or r.headers.get('Mcp-Session-Id')
        return None if notify else json.loads(r.read())['result']
def tool(name, arguments={}):
    return rpc('tools/call', {'name': name, 'arguments': arguments})['content'][0]['text']
try:
    rpc('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'server-standin', 'version': '0'}})
    rpc('notifications/initialized', {}, notify=True)
    tools = [t['name'] for t in rpc('tools/list', {})['tools']]
    print('STANDIN server connected through the forward: ' + ','.join(tools), flush=True)
    peer = None
    for _ in range(60):
        peer = next((p for p in json.loads(tool('peers'))['peers'] if not p.get('you')), None)
        if peer: break
        time.sleep(1)
    print('STANDIN server sent: ' + tool('send', {'to': peer['id'], 'message': 'ping from the server'}).split('\n')[0], flush=True)
except Exception as error:
    print('STANDIN server failed: %s' % error, flush=True)
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function docker(args, input) {
  const result = spawnSync('docker', args, { encoding: 'utf8', input, timeout: 300_000 });
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr}`);
  return result.stdout.trim();
}
const onServer = (script) =>
  spawnSync('docker', ['exec', '-u', 'probe', container, 'sh', '-c', script], {
    encoding: 'utf8',
  }).stdout.trim();

docker(['build', '-q', '-t', 'dachsterm-openssh-probe', 'tests/openssh']);
docker([
  'run',
  '-d',
  '--rm',
  '--name',
  container,
  '--label',
  'app.dachsterm.purpose=agent-channel-ssh-native',
  '-p',
  '127.0.0.1::22',
  '--tmpfs',
  '/run/probe:rw,noexec,nosuid,mode=0700',
  'dachsterm-openssh-probe',
]);

let pinned = 0;
/** The pane `open` adds, pinned by a mark of its own. */
async function newPane(page, open) {
  await page.evaluate(() =>
    document.querySelectorAll('section').forEach((pane) => (pane.dataset.old = 'yes')),
  );
  await open();
  const fresh = page.locator('section:not([data-old])', { has: page.locator('.xterm') });
  await expect(fresh).toHaveCount(1, { timeout: 20000 });
  const mark = `s${++pinned}`;
  await fresh.evaluate((pane, mark) => (pane.dataset.pinned = mark), mark);
  return page.locator(`[data-pinned="${mark}"]`);
}
const screen = (pane) => pane.locator('.xterm-accessibility-tree');

let app;
try {
  for (let i = 0; i < 60; i++) {
    if (spawnSync('docker', ['exec', container, 'test', '-f', '/run/probe/ready']).status === 0)
      break;
    await sleep(500);
  }
  const port = docker(['port', container, '22/tcp']).split(':').at(-1);
  const password = docker(['exec', container, 'cat', '/run/probe/password']);
  docker(
    [
      'exec',
      '-i',
      container,
      'sh',
      '-c',
      'cat > /usr/local/bin/claude && chmod 755 /usr/local/bin/claude',
    ],
    serverClaude,
  );

  app = await launchNativeApp({
    directory: path.join(directory, 'app'),
    env: cleanShell(directory, work),
  });
  const { page } = app;
  const state = () => page.evaluate(() => window.__TAURI_INTERNALS__.invoke('agent_channel_state'));
  const startJoined = (from, title, folder) =>
    newPane(page, async () => {
      await chooseTabMenu(page, `같은 경로에서 ${title}`, from);
      const dialog = page.getByRole('dialog', { name: `${title} 시작`, exact: true });
      await dialog.getByRole('textbox', { name: '폴더' }).fill(folder);
      await dialog.getByLabel('시작 방식').selectOption('new');
      await dialog.getByRole('checkbox', { name: '에이전트 채널 참여' }).check();
      await dialog.getByRole('button', { name: '시작', exact: true }).click();
    });

  // The receiver on this PC.
  const cmd = await newPane(page, () => shellRow(page, '명령 프롬프트').click());
  await expect(screen(cmd)).toHaveText(/\S/, { timeout: 20000 });
  const codex = await startJoined(cmd, 'Codex', work);

  // The sender on the server.
  const server = await newPane(page, async () => {
    await openNewConnectionForm(page);
    const form = page.getByRole('dialog');
    await form.getByLabel('이름', { exact: true }).fill('채널 서버');
    await form.getByLabel('호스트', { exact: true }).fill('127.0.0.1');
    await form.getByLabel('포트', { exact: true }).fill(port);
    await form.getByLabel('사용자', { exact: true }).fill('probe');
    await form.getByLabel('비밀번호', { exact: true }).fill(password);
    await form.getByLabel('인증정보 보관', { exact: true }).selectOption('forget');
    await form.getByRole('button', { name: '저장 후 연결', exact: true }).click();
    await page.getByRole('button', { name: '지문 확인 · 신뢰하고 연결', exact: true }).click();
  });
  await expect(server.locator('.connection-message')).toContainText('연결됨', { timeout: 20000 });
  const agent = await newPane(page, async () => {
    await chooseTabMenu(page, '같은 경로에서 Claude Code', server);
    const dialog = page.getByRole('dialog', { name: 'Claude Code 시작', exact: true });
    await dialog.getByRole('textbox', { name: '폴더' }).fill('/home/probe');
    await dialog.getByLabel('시작 방식').selectOption('new');
    await dialog.getByRole('checkbox', { name: '에이전트 채널 참여' }).check();
    await dialog.getByRole('button', { name: '시작', exact: true }).click();
    // The password was not kept: a new connection asks for it again.
    const auth = page.getByRole('dialog', { name: '채널 서버 인증' });
    if (
      await auth.waitFor({ timeout: 5000 }).then(
        () => true,
        () => false,
      )
    ) {
      await auth.getByLabel('비밀번호', { exact: true }).fill(password);
      await auth.getByRole('button', { name: '연결', exact: true }).click();
    }
  });
  await expect(screen(agent)).toContainText('STANDIN server sent', { timeout: 40000 });
  console.log('PASS the server stand-in reached the channel through the forward and sent');
  expect(onServer('stat -c %a ~/.dachsterm ~/.dachsterm/mcp-*')).toBe('700\n600');
  console.log('PASS the token file on the server is 0600 in a 0700 folder');

  const receiver = (await state()).members.find((m) => m.program === 'codex');
  // Shown, so its screen holds the lines.
  await page.locator(`[data-tab-key="session:${receiver.tab}"]`).click();
  await expect(screen(codex)).toContainText('inbox: ping (marked', { timeout: 30000 });
  const { members, messages } = await state();
  const sender = members.find((m) => m.program === 'claude');
  expect(sender.machine).toMatch(/^ssh:/);
  expect(sender.methods).toEqual(
    expect.arrayContaining(['initialize', 'tools/list', 'tools/call']),
  );
  expect(messages.map((m) => m.summary)).toEqual(['ping from the server']);
  for (const pane of [agent, codex])
    expect(await screen(pane).textContent()).not.toMatch(/[0-9a-f]{64}/);
  console.log("PASS this PC's stand-in read the server's 'ping'; no screen shows a token");

  const tab = page.locator(`[data-tab-key="session:${sender.tab}"]`);
  await tab.click();
  await tab.click({ button: 'right' });
  await page
    .getByRole('menu', { name: '탭 메뉴' })
    .getByRole('menuitem', { name: '탭 닫기', exact: true })
    .click();
  await expect.poll(async () => (await state()).members.length, { timeout: 15000 }).toBe(1);
  await expect.poll(() => onServer('ls -A ~/.dachsterm'), { timeout: 15000 }).toBe('');
  console.log('PASS closing the server tab leaves the channel and removes the token file');

  await app.stop();
  app = undefined;
} finally {
  await app?.stop({ force: true });
  spawnSync('docker', ['rm', '-f', container]);
  rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
