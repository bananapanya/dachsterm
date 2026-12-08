// The agent monitor (AM) reading a real OpenSSH server through the app's own SSH tab. The server
// is the Docker OpenSSH fixture with a made-up Claude Code folder and a live stand-in process; no
// Claude Code runs there. The session appears with the server's name, follows its transcript, offers
// the server's tab and a terminal in its folder, and leaves when its process ends. Before that, the
// usage status line is set up on the server from the session menu and undone again.
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp } from './lib/native-app.mjs';
import { checkStatusLineSetup, startingSettings } from './lib/statusline-setup-check.mjs';
import { openNewConnectionForm } from './native-workspace.mjs';

const container = `dachsterm-am-ssh-${randomUUID()}`;
const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-am-ssh-'));
const sessionId = randomUUID();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function docker(args, input) {
  const result = spawnSync('docker', args, { encoding: 'utf8', input, timeout: 300_000 });
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr}`);
  return result.stdout.trim();
}
const asProbe = (script, input) =>
  docker(['exec', '-i', '-u', 'probe', container, 'sh', '-c', script], input);
const iso = (ms) => new Date(ms).toISOString();
const assistant = (id, input, command) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: iso(Date.now()),
    gitBranch: 'main',
    message: {
      id,
      model: 'claude-sonnet-5-5',
      stop_reason: 'tool_use',
      usage: {
        input_tokens: input,
        output_tokens: 200,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      content: [{ type: 'tool_use', id: `t-${id}`, name: 'Bash', input: { command } }],
    },
  })}\n`;

docker(['build', '-q', '-t', 'dachsterm-openssh-probe', 'tests/openssh']);
docker([
  'run',
  '-d',
  '--rm',
  '--name',
  container,
  '--label',
  'app.dachsterm.purpose=agent-monitor-ssh-native',
  '-p',
  '127.0.0.1::22',
  '--tmpfs',
  '/run/probe:rw,noexec,nosuid,mode=0700',
  'dachsterm-openssh-probe',
]);
let app;
try {
  for (let i = 0; i < 60; i++) {
    if (spawnSync('docker', ['exec', container, 'test', '-f', '/run/probe/ready']).status === 0)
      break;
    await sleep(500);
  }
  const port = docker(['port', container, '22/tcp']).split(':').at(-1);
  const password = docker(['exec', container, 'cat', '/run/probe/password']);
  // The stand-in for a Claude Code process, run as the user the app signs in as.
  docker(['exec', '-d', '-u', 'probe', container, 'sleep', '600']);
  let pid = '';
  for (let i = 0; i < 20 && !pid; i++) {
    pid = spawnSync('docker', ['exec', container, 'pgrep', '-u', 'probe', '-x', 'sleep'], {
      encoding: 'utf8',
    }).stdout.trim();
    if (!pid) await sleep(250);
  }
  if (!pid) throw new Error('stand-in process did not start');
  const now = Date.now();
  const project = `/home/probe/.claude/projects/-home-probe-am-server-work`;
  asProbe(
    `mkdir -p /home/probe/am-server-work /home/probe/.claude/sessions ${project} && cat > /home/probe/.claude/sessions/${pid}.json`,
    JSON.stringify({
      pid: Number(pid),
      sessionId,
      cwd: '/home/probe/am-server-work',
      startedAt: now,
      status: 'busy',
      version: '2.1.335',
    }),
  );
  asProbe(
    `cat > ${project}/${sessionId}.jsonl`,
    `${JSON.stringify({ type: 'user', timestamp: iso(now), message: { role: 'user', content: 'check the server' } })}\n` +
      assistant('m1', 30_000, 'uname -a'),
  );
  asProbe('cat > /home/probe/.claude/settings.json', startingSettings);

  // Empty folders in place of this computer's own sessions: the menu below changes settings, and
  // must never open on one of them.
  const env = {
    CLAUDE_CONFIG_DIR: path.join(directory, 'claude'),
    CODEX_HOME: path.join(directory, 'codex'),
  };
  for (const folder of Object.values(env)) mkdirSync(folder);
  const opened = await launchNativeApp({ directory: path.join(directory, 'app'), env });
  app = opened;
  const { page } = opened;
  await expect(page.getByRole('heading', { name: '서버 작업의 편안한 시작' })).toBeVisible();
  await openNewConnectionForm(page);
  const form = page.getByRole('dialog');
  await form.getByLabel('이름', { exact: true }).fill('AM 서버');
  await form.getByLabel('호스트', { exact: true }).fill('127.0.0.1');
  await form.getByLabel('포트', { exact: true }).fill(port);
  await form.getByLabel('사용자', { exact: true }).fill('probe');
  await form.getByLabel('비밀번호', { exact: true }).fill(password);
  await form.getByLabel('인증정보 보관', { exact: true }).selectOption('forget');
  await form.getByRole('button', { name: '저장 후 연결', exact: true }).click();
  await page.getByRole('button', { name: '지문 확인 · 신뢰하고 연결', exact: true }).click();
  const pane = page.locator('.pane-cell:not([hidden])');
  await expect(pane.locator('.connection-message')).toContainText('연결됨', { timeout: 20000 });

  await page.locator('.toolbar-menu summary', { hasText: '도구' }).click();
  await page.getByRole('button', { name: '에이전트 세션 모니터', exact: true }).click();
  const summary = page.locator('.agent-monitor .sr-only');
  // 30,000 of an assumed 200,000 window: 15%.
  await expect(summary).toContainText('am-server-work working 15%', { timeout: 20000 });
  console.log('PASS a session on the SSH server appears through the app connection');

  asProbe(`cat >> ${project}/${sessionId}.jsonl`, assistant('m2', 100_000, 'df -h'));
  await expect(summary).toContainText('am-server-work working 50%', { timeout: 20000 });
  console.log('PASS records appended on the server are read');

  if (process.env.AM_SHOT) await page.screenshot({ path: process.env.AM_SHOT });
  // The server's session is chosen by name.
  const names = (await summary.innerText()).split(', ').map((s) => s.split(' ')[0]);
  const canvas = page.locator('.agent-monitor [tabindex="0"]').first();
  const openMenu = async () => {
    await canvas.focus();
    await page.keyboard.press('Home');
    for (let i = 0; i < names.indexOf('am-server-work'); i++)
      await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+F10');
    return page.getByRole('menu', { name: '세션 메뉴' });
  };
  await checkStatusLineSetup({
    page,
    label: 'SSH server',
    openMenu,
    read: (name) => {
      const file = `/home/probe/.claude/${name}`;
      const result = spawnSync(
        'docker',
        ['exec', '-u', 'probe', container, 'sh', '-c', `test -f '${file}' && cat '${file}'`],
        { encoding: 'utf8' },
      );
      return result.status === 0 ? result.stdout : null;
    },
    script: 'agent-monitor-statusline.sh',
    runners: { sh: (command, input) => asProbe(command, input) },
  });
  const menu = await openMenu();
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toBeVisible();
  await menu.getByRole('menuitem', { name: '이 폴더에서 터미널 열기' }).click();
  // The password was not kept, so the new connection asks for it again.
  const auth = page.getByRole('dialog', { name: 'AM 서버 인증' });
  await auth.getByLabel('비밀번호', { exact: true }).fill(password);
  await auth.getByRole('button', { name: '연결', exact: true }).click();
  const terminal = page.locator('.pane-cell:not([hidden])');
  await expect(terminal.locator('.connection-message')).toContainText('연결됨', { timeout: 20000 });
  // The new tab's shell is sent to the folder once it is up.
  await expect(terminal.locator('.xterm-accessibility-tree')).toContainText(
    'cd /home/probe/am-server-work',
    { timeout: 15000 },
  );
  const input = terminal.locator('.xterm-helper-textarea');
  await input.focus();
  await input.evaluate((element) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'printf "AMPWD:%s\\n" "$PWD"');
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await input.press('Enter');
  await expect(terminal.locator('.xterm-accessibility-tree')).toContainText(
    'AMPWD:/home/probe/am-server-work',
    { timeout: 15000 },
  );
  console.log('PASS the session menu opens a terminal on the server in its folder');

  docker(['exec', container, 'kill', pid]);
  await page.getByRole('tab', { name: '에이전트 세션 모니터' }).click();
  await expect(summary).not.toContainText('am-server-work', { timeout: 20000 });
  console.log('PASS the session leaves when its process on the server ends');
} finally {
  await app?.stop({ force: true });
  spawnSync('docker', ['rm', '-f', container]);
  rmSync(directory, { recursive: true, force: true });
}
