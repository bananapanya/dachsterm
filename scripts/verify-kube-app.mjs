// KV.6, KV.11 and KV.13 in the real app against a real OpenSSH server and a real kind cluster:
// the live log board, operate mode and a pod delete from the tree, and a local cluster tab that runs
// this computer's kubectl (a pod shell, logs, a port forward, and no kubectl left once the tab closes). Then the
// same workspace in English (I18N.3), listing any Korean text it still shows. Windows only, like
// the other kube checks. Never print the fixture's passwords.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchNativeApp, testBinary } from './lib/native-app.mjs';
import { docker, kubeFixture, kubeScreen } from './lib/kube-native.mjs';
import { chooseTabMenu, showSidebarView } from './native-workspace.mjs';

const clusterArg = process.argv.find((arg) => arg.startsWith('--cluster='));
const cluster = clusterArg ? clusterArg.slice('--cluster='.length) : 'dachsterm-kapp';
const keep = process.argv.includes('--keep');
const executable = testBinary();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pass = (text) => console.log(`PASS ${text}`);
const fixture = (action) => kubeFixture(cluster, action);
const namespace = 'kapp';
const K = '/opt/kube/bin/kubectl --kubeconfig /opt/kube/config';

// Each pod serves a page on 8080 and writes a line with its own name every second.
const podCommand = `mkdir -p /www; echo KAPP_PAGE > /www/index.html; httpd -p 8080 -h /www; i=0; while true; do echo "$(hostname) KAPP_LINE $i"; i=$((i+1)); sleep 1; done`;
const manifest = `
apiVersion: v1
kind: Namespace
metadata: { name: ${namespace} }
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: web, namespace: ${namespace} }
spec:
  replicas: 2
  selector: { matchLabels: { app: web } }
  template:
    metadata: { labels: { app: web } }
    spec:
      terminationGracePeriodSeconds: 1
      containers:
        - name: app
          image: busybox:1.36
          ports: [{ name: http, containerPort: 8080 }]
          command: ['sh', '-c', ${JSON.stringify(podCommand)}]
---
apiVersion: v1
kind: Service
metadata: { name: web, namespace: ${namespace} }
spec:
  selector: { app: web }
  ports: [{ name: http, port: 80, targetPort: http }]
`;

/** kind writes the address Docker publishes on this computer. */
function localKubeconfig() {
  const result = spawnSync(
    'wsl',
    [
      '-d',
      'Ubuntu-24.04',
      '--exec',
      'bash',
      '-c',
      '"$HOME/.local/bin/kind" get kubeconfig --name "$1"',
      'kind',
      cluster,
    ],
    { encoding: 'utf8', timeout: 60_000 },
  );
  if (result.status !== 0) throw new Error('kind get kubeconfig failed');
  return result.stdout;
}

/** kubectl processes the app itself started, all or those of one `command`. */
function kubectlChildren(pid, command = '') {
  const result = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `@(Get-CimInstance Win32_Process -Filter "Name='kubectl.exe' AND ParentProcessId=${pid} AND CommandLine LIKE '%${command}%'").Count`,
    ],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true },
  );
  return Number(result.stdout.trim());
}

function connects(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
}

const hangul = /[ᄀ-ᇿ㄰-㆏가-힣]/;
const korean = new Map();
/** Visible text and the names a screen reader hears, wherever they still are in Korean. */
async function collectKorean(where, locator) {
  const texts = await locator.evaluate((root) => {
    const found = root.innerText.split('\n');
    for (const element of root.querySelectorAll('[aria-label],[title],[placeholder]'))
      for (const name of ['aria-label', 'title', 'placeholder'])
        if (element.getAttribute(name)) found.push(`[${name}] ${element.getAttribute(name)}`);
    return found;
  });
  for (const text of texts.map((line) => line.trim()))
    if (hangul.test(text) && !korean.has(text)) korean.set(text, where);
}

if (process.platform !== 'win32') throw new Error('This check drives WebView2 on Windows.');
let stage = 'fixture';
const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-kube-app-'));
const env = fixture('up');
const container = env.SSH_CONTAINER;
const inServer = (script) => docker(['exec', container, 'sh', '-c', script]);
let app;
let failed = false;

try {
  stage = 'cluster objects';
  docker([
    'exec',
    container,
    'sh',
    '-c',
    `cat > /tmp/kapp.yaml <<'YAML'\n${manifest}\nYAML\n${K} apply -f /tmp/kapp.yaml`,
  ]);
  inServer(`${K} -n ${namespace} rollout status deployment/web --timeout=180s`);
  const pods = () =>
    inServer(
      `${K} -n ${namespace} get pods -l app=web -o go-template='{{range .items}}{{if not .metadata.deletionTimestamp}}{{.metadata.name}} {{end}}{{end}}'`,
    )
      .split(' ')
      .filter(Boolean)
      .sort();
  const [first, second] = pods();
  const config = path.join(directory, 'kind kubeconfig');
  await writeFile(config, localKubeconfig());
  // The app looks where kubectl does; the user's own ~/.kube/config is left alone.
  process.env.KUBECONFIG = config;

  stage = 'launch';
  app = await launchNativeApp({ executable, directory });
  const { page } = app;
  page.setDefaultTimeout(20_000);
  await expect(page.getByRole('heading', { name: '서버 작업의 편안한 시작' })).toBeVisible();
  const { pane, header, addSession, connect } = kubeScreen(page, Number(env.SSH_PORT));
  const password = inServer('cat /run/probe/password');
  const tree = () => pane().getByRole('tree');
  const row = (name) =>
    tree()
      .getByRole('treeitem')
      .filter({ has: page.getByText(name, { exact: true }) })
      .first();
  const sessionTabs = () => page.locator('.session-tab');
  const open = async (context, pod) => {
    await pane().getByLabel('context', { exact: true }).selectOption(context);
    await pane().getByLabel('namespace', { exact: true }).selectOption(namespace);
    await pane().getByRole('button', { name: '시작', exact: true }).click();
    await expect(row(pod)).toContainText('Running', { timeout: 40_000 });
  };

  stage = 'open the tree';
  await addSession('kube-app', 'probe', 'kubernetes');
  await connect('kube-app', password);
  await open(`kind-${cluster}`, first);

  stage = 'live log board';
  const board = () => pane().getByRole('tabpanel', { name: '실시간 로그' });
  const boardPane = (name) => board().locator('section.kube-board-pane').filter({ hasText: name });
  await row('Deployment/web').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '실시간 로그 보기', exact: true }).click();
  await expect(header().getByRole('tab', { name: '실시간 로그' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(boardPane(first)).toContainText(`${first} KAPP_LINE`, { timeout: 40_000 });
  await expect(boardPane(second)).toContainText(`${second} KAPP_LINE`, { timeout: 40_000 });
  await board().getByLabel('로그 필터', { exact: true }).fill(`!${first}`);
  await expect(boardPane(first)).not.toContainText('KAPP_LINE');
  await expect(boardPane(second)).toContainText('KAPP_LINE');
  await board().getByLabel('로그 필터', { exact: true }).fill('');
  await board().getByRole('button', { name: '합쳐 보기', exact: true }).click();
  await expect(board()).toContainText(`${first} KAPP_LINE`);
  await expect(board()).toContainText(`${second} KAPP_LINE`);
  await board().getByRole('button', { name: '나눠 보기', exact: true }).click();
  await page.screenshot({ path: path.join(directory, 'board.png') });
  pass('a workload opens the live board with a pane per pod, the filter and the merged view');

  stage = 'pod delete needs operate mode';
  await header().getByRole('tab', { name: '트리', exact: true }).click();
  await row(first).click({ button: 'right' });
  const podMenu = page.getByRole('menu', { name: '파드 메뉴' });
  await expect(podMenu.getByRole('menuitem', { name: /^파드 삭제/ })).toBeDisabled();
  await page.keyboard.press('Escape');
  await header().getByRole('button', { name: '조회 모드', exact: true }).click();
  const asking = page.getByRole('dialog', { name: '운영 모드 켜기' });
  await expect(asking).toContainText(`kind-${cluster}`);
  await asking.getByRole('button', { name: '운영 모드 켜기', exact: true }).click();
  await expect(header().getByRole('button', { name: '운영 모드', exact: true })).toBeVisible();
  await row(first).click({ button: 'right' });
  await podMenu.getByRole('menuitem', { name: /^파드 삭제/ }).click();
  const confirm = page.getByRole('dialog', { name: '파드 삭제' });
  await expect(confirm).toContainText(`pod/${first}`);
  await expect(confirm).toContainText(namespace);
  await expect(confirm.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  assert.deepEqual(pods(), [first, second], 'nothing ran before the confirmation');
  await confirm.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(confirm).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => pods().includes(first), { timeout: 60_000 }).toBe(false);
  inServer(`${K} -n ${namespace} rollout status deployment/web --timeout=120s`);
  await expect(row(first)).toHaveCount(0, { timeout: 40_000 });
  const [third, fourth] = pods();
  const replacement = third === second ? fourth : third;
  await expect(row(replacement)).toBeVisible({ timeout: 40_000 });
  await header().getByRole('button', { name: '운영 모드', exact: true }).click();
  await expect(header().getByRole('button', { name: '조회 모드', exact: true })).toBeVisible();
  pass('a pod is deleted only in operate mode, after a confirmation naming it, and is replaced');

  // U4: a pod shell is a tab of its own. Ending its connection returns to the pod in the tree; a
  // pod that went away offers a reconnect to its workload's new pod. It runs on the replacement
  // pod, since the stages after this one use `second`.
  stage = 'pod shell tab';
  const shell = page.getByRole('region', { name: new RegExp(`^kind-${cluster} · .* 터미널$`) });
  const typed = async (where, marker) => {
    // A key typed before the shell's prompt is lost to its line editor.
    const screen = () => where.locator('.xterm-accessibility-tree').innerText();
    await expect.poll(async () => (await screen()).trimEnd(), { timeout: 20_000 }).toMatch(/[#$]$/);
    await where.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type(`echo ${marker}_$((6*7))`);
    await page.keyboard.press('Enter');
    await expect(where.locator('.xterm-accessibility-tree')).toContainText(`${marker}_42`, {
      timeout: 20_000,
    });
  };
  const openShell = async (pod) => {
    await row(pod).click({ button: 'right' });
    // The item shows its shortcut after the name.
    await podMenu.getByRole('menuitem', { name: /^셸/ }).click();
    await expect(sessionTabs()).toHaveCount(2);
    await typed(shell, 'POD_SHELL');
  };
  await openShell(replacement);
  await chooseTabMenu(page, '연결 종료', shell);
  await expect(sessionTabs()).toHaveCount(1, { timeout: 15_000 });
  await expect(row(replacement)).toBeVisible();
  pass('a pod shell opens from the tree as a tab, and ending it returns to the pod');

  stage = 'pod shell reconnect';
  await openShell(replacement);
  const before = await shell.getAttribute('data-connection-id');
  inServer(`${K} -n ${namespace} delete pod ${replacement} --wait=false`);
  await expect(shell).toContainText('파드가 사라졌습니다', { timeout: 60_000 });
  inServer(`${K} -n ${namespace} rollout status deployment/web --timeout=120s`);
  await shell.getByRole('button', { name: '재접속', exact: true }).click();
  await expect.poll(() => shell.getAttribute('data-connection-id')).not.toBe(before);
  await typed(shell, 'POD_AGAIN');
  await page.keyboard.type('echo HOST_$(hostname)_END');
  await page.keyboard.press('Enter');
  const host = async () =>
    [...(await shell.locator('.xterm-accessibility-tree').innerText()).matchAll(/HOST_(\S+)_END/g)]
      .map((m) => m[1])
      .filter((name) => !name.startsWith('$'))
      .pop();
  await expect.poll(host).toBeTruthy();
  assert.notEqual(await host(), replacement, 'the shell is on the new pod');
  pass("a pod that went away is reconnected to its workload's new pod, in the same tab");

  stage = 'pod shell tab menu';
  // A pod shell lives on its parent tab's connection, so it does not move to a window of its own.
  await shell.dispatchEvent('pointerdown');
  await page.locator('.tab-strip .session-tab.selected [role="tab"]').click({ button: 'right' });
  const tabMenu = page.getByRole('menu', { name: '탭 메뉴' });
  await expect(tabMenu.getByRole('menuitem', { name: /^탭 닫기/ })).toBeVisible();
  await expect(tabMenu.getByRole('menuitem', { name: /^새 창으로 분리/ })).toHaveCount(0);
  await tabMenu.getByRole('menuitem', { name: /^탭 닫기/ }).click();
  await expect(sessionTabs()).toHaveCount(1, { timeout: 15_000 });
  pass('a pod shell tab offers no separate window, and closing it leaves the cluster tab');

  stage = 'local cluster tab';
  await showSidebarView(page, '연결');
  await page.locator('button.local-target').filter({ hasText: '로컬 클러스터' }).click();
  await expect(sessionTabs()).toHaveCount(2);
  await expect(pane().locator('.kube-setup-found')).toContainText('kubectl.exe');
  await expect(pane().locator('.kube-setup-found')).toContainText(config);
  // `first` was deleted above.
  await open(`kind-${cluster}`, second);
  await expect(header().getByRole('tab', { name: '로컬 터미널', exact: true })).toBeVisible();
  pass("a local cluster tab finds this computer's kubectl and the KUBECONFIG cluster");

  stage = 'local pod shell';
  await row(second).click({ button: 'right' });
  await podMenu.getByRole('menuitem', { name: /^셸/ }).click();
  await expect(sessionTabs()).toHaveCount(3);
  await typed(shell, 'LOCAL_SHELL');
  // More than a screen at once, every line of it in order.
  await page.keyboard.type('seq 1 20000; echo SEQ_$((20000+1))');
  await page.keyboard.press('Enter');
  await expect(shell.locator('.xterm-accessibility-tree')).toContainText(
    /19999\s*20000\s*SEQ_20001/,
    {
      timeout: 60_000,
    },
  );
  assert.equal(
    kubectlChildren(app.app.pid, ' exec '),
    1,
    'the shell is one kubectl on this computer',
  );
  await chooseTabMenu(page, '연결 종료', shell);
  await expect(sessionTabs()).toHaveCount(2, { timeout: 15_000 });
  await expect.poll(() => kubectlChildren(app.app.pid, ' exec '), { timeout: 20_000 }).toBe(0);
  pass("a pod shell through this computer's kubectl prints 20,000 lines and leaves no kubectl");

  stage = 'local port forward';
  await row(second).click({ button: 'right' });
  await podMenu.getByRole('menuitem', { name: '포트 포워딩…', exact: true }).click();
  const forward = page.getByRole('dialog', { name: `pod/${second} 포트 포워딩` });
  await expect(forward).toContainText('이 PC의 kubectl이 포트를 엽니다.');
  await expect(forward.getByRole('radio').first()).toBeChecked({ timeout: 30_000 });
  await forward.getByRole('button', { name: '포워딩 시작', exact: true }).click();
  const opened = forward.locator('.kube-forward-row code');
  const address = (await opened.innerText({ timeout: 30_000 })).trim();
  const port = Number(address.split(':').pop());
  assert(port > 0, `a local address: ${address}`);
  const page8080 = await (await fetch(`http://${address}/`)).text();
  assert.match(page8080, /KAPP_PAGE/);
  await forward.getByRole('button', { name: '닫기', exact: true }).click();
  pass(`the local kubectl forwarded pod/${second}:8080 to ${address}`);

  stage = 'local live logs';
  await row('Deployment/web').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '실시간 로그 보기', exact: true }).click();
  await expect(boardPane(second)).toContainText(`${second} KAPP_LINE`, { timeout: 40_000 });
  const pid = app.app.pid;
  const running = kubectlChildren(pid);
  assert(running >= 2, `kubectl port-forward and logs run on this computer, saw ${running}`);
  pass(`local logs stream through this computer's kubectl (${running} kubectl running)`);

  stage = 'closing the local tab ends its kubectl';
  await sessionTabs()
    .filter({ hasText: '로컬 클러스터' })
    .getByRole('button', { name: /탭 닫기/ })
    .click();
  await expect(sessionTabs()).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => kubectlChildren(pid), { timeout: 20_000 }).toBe(0);
  assert.equal(await connects(port), false, 'the forwarded port is closed');
  pass('closing the tab left no kubectl and closed the forwarded port');

  stage = 'English';
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '설정', exact: true });
  await settings.getByRole('tab', { name: '일반', exact: true }).click();
  await settings.getByRole('combobox', { name: '언어', exact: true }).selectOption('en');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The shared helper names the header in Korean; here its name is translated too.
  const enHeader = () => pane().getByRole('tablist', { name: 'Kubernetes view', exact: true });
  await expect(enHeader().getByRole('tab', { name: /^tree$/i })).toBeVisible();
  await enHeader()
    .getByRole('tab', { name: /^tree$/i })
    .click();
  await collectKorean('header', enHeader());
  await collectKorean('tree', tree());
  await row('Deployment/web').click({ button: 'right' });
  await collectKorean('workload menu', page.getByRole('menu'));
  await page.getByRole('menuitem', { name: 'Details', exact: true }).click();
  const panel = () => pane().locator('.kube-panel');
  await expect(panel()).toContainText('busybox:1.36', { timeout: 30_000 });
  await collectKorean('workload panel: overview', panel());
  for (const tab of (await panel().getByRole('tab').all()).slice(1)) {
    await tab.click();
    await sleep(2500);
    await collectKorean(`workload panel: ${await tab.innerText()}`, panel());
  }
  await page.keyboard.press('Escape');
  const node = inServer(`${K} -n ${namespace} get pod ${second} -o jsonpath='{.spec.nodeName}'`);
  await tree().getByRole('treeitem').first().locator('.kube-tree-fold').click();
  await row(node.trim()).dblclick();
  await expect(panel()).toContainText('KubeletReady', { timeout: 30_000 });
  await collectKorean('node panel: overview', panel());
  for (const tab of (await panel().getByRole('tab').all()).slice(1)) {
    await tab.click();
    await sleep(2500);
    await collectKorean(`node panel: ${await tab.innerText()}`, panel());
  }
  await page.keyboard.press('Escape');
  await tree().getByRole('treeitem').first().locator('.kube-tree-fold').click();
  await row(second).click({ button: 'right' });
  await collectKorean('pod menu', page.getByRole('menu'));
  await page.getByRole('menuitem', { name: /^Port Forwarding/i }).click();
  const forwardDialog = page.getByRole('dialog');
  await expect(forwardDialog.getByRole('radio').first()).toBeChecked({ timeout: 30_000 });
  await collectKorean('port-forward dialog', forwardDialog);
  await forwardDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await enHeader()
    .getByRole('tab', { name: /^log search$/i })
    .click();
  const search = pane().getByRole('tabpanel', { name: /^log search$/i });
  await search.getByLabel(/^range type$/i).selectOption('workload');
  await search.getByLabel(/^range$/i).fill(`${namespace}/Deployment/web`);
  await search.getByLabel(/^keyword$/i).fill('KAPP_LINE');
  await search.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(search.locator('.kube-search-body [role="row"]').first()).toContainText(
    'KAPP_LINE',
    { timeout: 60_000 },
  );
  await collectKorean('log search', search);
  await enHeader()
    .getByRole('tab', { name: /^real-time logs$/i })
    .click();
  await collectKorean('live log board', pane());
  await page.screenshot({ path: path.join(directory, 'english.png') });
  for (const [text, where] of korean) console.log(`KOREAN ${where}: ${text}`);
  assert.equal(korean.size, 0, 'English mode shows no Korean text');
  pass('English mode walked the tree, panels, port forward and log search with no Korean left');
} catch (error) {
  failed = true;
  console.error(`FAILED at: ${stage}`);
  console.error(error instanceof assert.AssertionError ? error.message : error.constructor.name);
  console.error(String(error?.message ?? '').slice(0, 800));
  try {
    await app?.page.screenshot({
      path: path.resolve('test-results-native', 'kube-app-failure.png'),
    });
  } catch {
    // The window may already be gone; the stage name above is still reported.
  }
} finally {
  await app?.stop();
  await sleep(200);
  await rm(directory, { recursive: true, force: true }).catch(() => {});
  if (!keep) fixture('down');
}
process.exit(failed ? 1 : 0);
