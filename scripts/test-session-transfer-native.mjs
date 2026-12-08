// Real isolated WebView2 + OpenSSH + Windows credential store, using ephemeral fixture credentials.
// Never print assertion traces or capture authentication fields.
// On a Mac, `node scripts/run-engine-probe.mjs --native --session-transfer` gives the OpenSSH
// server; run by itself, the script checks the parts that need none. What saves a password goes
// to the person's own login Keychain there, so it takes DACHSTERM_TEST_KEYCHAIN=1.
import { expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { mac, maySaveSecrets } from './lib/local-shell.mjs';
import { launchNativeApp } from './lib/native-app.mjs';
import { showSidebarView } from './native-workspace.mjs';
const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-transfer-'));
const password = process.env.DACHSTERM_PROBE_PASSWORD;
const server = !mac || Boolean(process.env.DACHSTERM_PROBE_PORT && password);
let page, handle;
let stage = 'launch';
async function launch() {
  handle = await launchNativeApp({ directory });
  ({ page } = handle);
  page.setDefaultTimeout(15000);
  await expect(page.getByRole('heading', { name: '서버 작업의 편안한 시작' })).toBeVisible();
}
async function invoke(command, args = {}) {
  return page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {
    command,
    args,
  });
}
async function stop() {
  await handle?.stop();
  handle = null;
}
const make = (name) => ({
  id: name,
  name,
  host: '127.0.0.1',
  port: server ? Number(process.env.DACHSTERM_PROBE_PORT) : 22,
  username: 'probe',
  auth: 'password',
  protocol: 'ssh',
  tlsCaPath: '',
  encoding: 'utf-8',
  keyPath: '',
  groupId: 'import-group',
  favorite: false,
  timeout: 15,
  keepalive: 5,
  lastConnected: null,
  hasSecret: false,
});
const bundle = {
  format: 'dachsterm.sessions',
  version: 2,
  profiles: ['저장 동의', '이번만', '실패 암호', '신뢰 취소'].map(make),
  groups: [{ id: 'import-group', name: '가져온 세션' }],
  tunnels: [],
};
async function open(name, remember, value) {
  // A connected tab turns the sidebar to its files; the sessions are on the connections view.
  await showSidebarView(page, '연결');
  await page.locator('.profile-target').filter({ hasText: name }).dblclick();
  const dialog = page.getByRole('dialog', { name: `${name} 인증` });
  await expect(dialog.getByRole('checkbox')).not.toBeChecked();
  await dialog.getByLabel('비밀번호', { exact: true }).fill(value);
  if (remember) await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: '연결', exact: true }).click();
}
const pane = () => page.locator('.pane-cell.focused .terminal-pane');
async function close(name) {
  await page.getByRole('button', { name: `${name} 탭 닫기`, exact: true }).click();
}
try {
  await launch();
  stage = 'v2 import transaction';
  assert.equal(await invoke('config_apply', { data: JSON.stringify(bundle) }), 4);
  const first = (await invoke('sessions')).profiles;
  assert.equal(first.length, 4);
  assert(first.every((p) => !p.hasSecret && !bundle.profiles.some((q) => p.id === q.id)));
  await assert.rejects(
    invoke('config_apply', { data: JSON.stringify({ ...bundle, password: 'not-allowed' }) }),
  );
  assert.equal((await invoke('sessions')).profiles.length, 4);
  await page.reload();
  if (server) {
    stage = 'host trust rejection does not save';
    await open('신뢰 취소', true, password);
    await expect(page.getByRole('alert', { name: '최초 호스트키 확인' })).toBeVisible();
    await page.getByRole('button', { name: '거부', exact: true }).click();
    await expect(pane().locator('.connection-message')).toContainText(/거부|취소|종료/);
    assert.equal(
      (await invoke('sessions')).profiles.find((p) => p.name === '신뢰 취소').hasSecret,
      false,
    );
    await close('신뢰 취소');
    stage = 'wrong password never saved';
    await open('실패 암호', true, 'deliberately-invalid');
    await expect(page.getByRole('alert', { name: '최초 호스트키 확인' })).toBeVisible();
    await page.getByRole('button', { name: '지문 확인 · 신뢰하고 연결', exact: true }).click();
    await expect(pane().locator('.connection-message')).toContainText('인증이 거부');
    assert.equal(
      (await invoke('sessions')).profiles.find((p) => p.name === '실패 암호').hasSecret,
      false,
    );
    await close('실패 암호');
    stage = 'successful one-time password stays unsaved';
    await open('이번만', false, password);
    await expect(pane().locator('.connection-message')).toContainText('연결됨');
    assert.equal(
      (await invoke('sessions')).profiles.find((p) => p.name === '이번만').hasSecret,
      false,
    );
    await close('이번만');
  }
  if (server && maySaveSecrets) {
    stage = 'successful consent saves credential';
    await open('저장 동의', true, password);
    await expect(pane().locator('.connection-message')).toContainText('암호를 보안 저장소에 저장');
    assert.equal(
      (await invoke('sessions')).profiles.find((p) => p.name === '저장 동의').hasSecret,
      true,
    );
    await close('저장 동의');
  }
  stage = 'secret-free recovery copy';
  await invoke('recovery_create');
  const recoveryFiles = await readdir(path.join(directory, 'recovery'));
  const copies = recoveryFiles.filter((s) => s.endsWith('.json'));
  assert(copies.length > 0);
  for (const file of copies) {
    const data = await readFile(path.join(directory, 'recovery', file), 'utf8');
    assert(!password || !data.includes(password));
    const parsed = JSON.parse(data);
    // Recovery copies are the current session format, v4 since CG.1.
    assert.equal(parsed.version, 4);
    assert(parsed.profiles.every((p) => !p.hasSecret));
  }
  if (server && maySaveSecrets) {
    stage = 'restart reuses saved credential';
    await stop();
    await launch();
    await showSidebarView(page, '연결');
    await page.locator('.profile-target').filter({ hasText: '저장 동의' }).dblclick();
    await expect(pane().locator('.connection-message')).toContainText('연결됨');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await close('저장 동의');
  }
  stage = 'native transfer settings layout';
  await invoke('vault_action', {
    action: 'configure',
    password: '',
    newPassword: randomBytes(32).toString('base64url'),
    profileId: null,
  });
  await invoke('vault_lock');
  if (server) {
    stage = 'locked vault reports save failure without dropping connection';
    await open('이번만', true, password);
    await expect(pane().locator('.connection-message')).toContainText('암호 저장에 실패');
    assert.equal(
      (await invoke('sessions')).profiles.find((p) => p.name === '이번만').hasSecret,
      false,
    );
    await expect(pane().locator('.xterm-helper-textarea')).toBeVisible();
    await close('이번만');
  }
  stage = 'native transfer settings layout';
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('tab', { name: '가져오기·내보내기', exact: true }).click();
  await expect(page.getByRole('region', { name: '세션 가져오기와 내보내기' })).toBeVisible();
  await page.setViewportSize({ width: 560, height: 820 });
  await page.getByRole('button', { name: '파일 선택 · 미리보기' }).scrollIntoViewIfNeeded();
  await mkdir('test-results-native', { recursive: true });
  await page.screenshot({ path: 'test-results-native/session-transfer.png' });
  await page.keyboard.press('Escape');
  stage = 'credential cleanup and persistence';
  for (const p of (await invoke('sessions')).profiles) await invoke('delete_session', { id: p.id });
  assert.equal((await invoke('sessions')).profiles.length, 0);
  const db = await readFile(path.join(directory, 'sessions.sqlite3'));
  assert(!password || !db.includes(Buffer.from(password)));
  console.log(
    `PASS I.1 real ${mac ? 'WKWebView' : 'WebView2'}: ${[
      'v2 import/rollback',
      ...(server ? ['trust rejection', 'wrong password', 'one-time use'] : []),
      ...(server && maySaveSecrets
        ? ['consent after login', 'OS credential reuse after restart']
        : []),
      ...(server ? ['locked-vault save failure'] : []),
      // With no password saved, that a recovery copy holds none says nothing.
      server && maySaveSecrets ? 'secret-free recovery and cleanup' : 'recovery copy and cleanup',
    ].join(', ')}`,
  );
  if (!server)
    console.log(
      'SKIP every login: no OpenSSH server (run-engine-probe --native --session-transfer)',
    );
  if (!maySaveSecrets)
    console.log(
      'SKIP saving a password and using it after a restart: no DACHSTERM_TEST_KEYCHAIN=1',
    );
} catch {
  console.error(`FAIL I.1 native stage: ${stage} (details suppressed to protect credentials)`);
  // Alerts and connection status are app-authored strings, never entered credentials.
  if (page)
    console.error(
      'UI states:',
      await page
        .locator('[role=alert], .connection-message')
        .allTextContents()
        .catch(() => []),
    );
  // Password fields are masked in the picture as well as on screen.
  await page
    ?.screenshot({
      path: 'test-results-native/session-transfer-failure.png',
      mask: [page.locator('input[type=password]')],
    })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  if (page && handle) {
    try {
      for (const p of (await invoke('sessions')).profiles)
        await invoke('delete_session', { id: p.id });
    } catch {
      /* only isolated test data */
    }
  }
  await stop();
  await rm(directory, { recursive: true, force: true }).catch(() => {});
}
