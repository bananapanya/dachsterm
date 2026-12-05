// IX.9 named workspaces with SSH tabs, in the real app against the real OpenSSH fixture: a tab
// saved in a folder comes back there with one `cd` line, a checked tunnel starts once its tab
// connects and a failed one goes to the activity list, a named folder takes the tab's file view
// there, two password windows wait in turn and cancelling one shows the next, a tmux tab saves no
// folder and attaches to the same session, and a locked vault opens every waiting tab after one
// unlock. Run by test-native.mjs with `--named-workspace-only` (`npm run test:named-workspace:ssh`).
// The fixture's throwaway password is typed into the app and never printed.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';
import { choosePalette, showSidebarView } from './native-workspace.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function verifyNamedWorkspaceSsh({
  page,
  pane,
  invoke,
  command,
  output,
  connected,
  probe,
  docker,
  setStage,
}) {
  const MAIN = 'OpenSSH 테스트';
  const tabs = () => page.locator('.tab-strip').getByRole('tab');
  const tabNamed = (name) => page.locator('.session-tab').filter({ hasText: name });
  const profiles = async () => (await invoke('sessions')).profiles;
  const profileId = async (name) => (await profiles()).find((p) => p.name === name).id;
  const remotePath = () => page.getByLabel('원격 경로', { exact: true });
  const asProbe = (script) =>
    docker(['exec', '-u', 'probe', probe('CONTAINER'), 'sh', '-c', script]).trim();
  const closeTab = async (name) => {
    await page.getByRole('button', { name: `${name} 탭 닫기`, exact: true }).click();
    await expect(tabNamed(name)).toHaveCount(0);
  };
  const saveFromPalette = async (name, check) => {
    // The save window reads the running tunnels the main window last polled (every 2s).
    for (let attempt = 0; ; attempt++) {
      await choosePalette(page, '지금 배치를 작업 공간으로 저장');
      const save = page.getByRole('dialog', { name: '작업 공간으로 저장' });
      if ((await check(save)) || attempt > 8) {
        await save.getByLabel('이름').fill(name);
        await save.getByRole('button', { name: '저장', exact: true }).click();
        await expect(save).toHaveCount(0);
        return;
      }
      await save.getByRole('button', { name: '취소', exact: true }).click();
      await sleep(1000);
    }
  };
  const openFromPalette = async (name, count) => {
    await page.keyboard.press('ControlOrMeta+Shift+P');
    const palette = page.getByRole('dialog', { name: '명령 팔레트' });
    await palette.getByRole('combobox', { name: '명령 팔레트 검색' }).fill(name);
    // A session of the same name may come first; the workspace item says it opens a workspace.
    const item = palette
      .getByRole('option')
      .filter({ hasText: name })
      .filter({ hasText: '작업 공간 열기' })
      .first();
    await expect(item).toBeVisible();
    await item.click();
    const confirm = page.getByRole('dialog', { name: `작업 공간 열기 · ${name}` });
    await expect(confirm.getByRole('heading', { name: `열 탭 ${count}개` })).toBeVisible();
    return confirm;
  };
  const byName = async (name) =>
    (await invoke('named_workspace_list')).find((w) => w.name === name);
  const readSaved = async (name) => invoke('named_workspace_get', { id: (await byName(name)).id });
  const tunnelOn = async (port) =>
    (await invoke('tunnel_list')).find((t) => t.port === port && t.status === 'running');
  const group = (tab) => ({ type: 'group', tabs: [tab], active: 0 });
  // Sessions saved through IPC reach the window's list only when it loads again; no tab is open
  // at these points, so nothing is lost.
  const reloadUi = async () => {
    await page.reload();
    await showSidebarView(page, '연결');
    await expect(page.locator('.profile-card').first()).toBeVisible({ timeout: 20000 });
  };
  const savedTab = async (name) => ({
    kind: 'saved',
    profileId: await profileId(name),
    label: name,
  });

  // The tab of the main session, in a folder with a space, with a saved tunnel running.
  setStage('IX.9 SSH tab in a folder with a running saved tunnel');
  const folder = `/tmp/ix9 ssh ${randomUUID().slice(0, 8)}`;
  await command(`mkdir -p '${folder}' && cd '${folder}'`);
  await showSidebarView(page, '파일');
  await expect(remotePath()).toHaveAttribute('data-path', folder, { timeout: 20000 });
  const mainId = await profileId(MAIN);
  const tunnelPort = await freePort();
  const tunnel = {
    id: randomUUID(),
    profileId: mainId,
    name: 'IX9 터널',
    kind: 'local',
    port: tunnelPort,
    host: '127.0.0.1',
    targetPort: 22,
    autoStart: false,
  };
  await invoke('tunnel_save', { configs: [...(await invoke('tunnel_configs')), tunnel] });
  await invoke('tunnel_start', {
    id: await pane().getAttribute('data-connection-id'),
    config: tunnel,
  });
  await expect.poll(() => tunnelOn(tunnelPort), { timeout: 15000 }).toBeTruthy();
  const NAME = 'IX9 SSH';
  await saveFromPalette(NAME, async (save) => {
    const box = save.getByRole('checkbox', { name: /IX9 터널/ });
    return (await box.count()) > 0 && (await box.isChecked());
  });
  let saved = await readSaved(NAME);
  assert.equal(saved.data.root.type, 'group');
  assert.equal(saved.data.root.tabs[0].kind, 'saved');
  assert.equal(saved.data.root.tabs[0].profileId, mainId);
  assert.equal(saved.data.root.tabs[0].folder, folder);
  assert.deepEqual(saved.data.tunnels, [tunnel.id]);
  console.log('PASS IX.9 saved an SSH tab with its folder and its running saved tunnel');

  // A named folder for this session, added to the saved workspace as the folder window would.
  const named = {
    name: 'IX9 서버 폴더',
    place: { kind: 'saved', profileId: mainId },
    path: '/etc',
  };
  await invoke('named_workspace_save', {
    id: saved.id,
    name: NAME,
    data: { ...saved.data, folders: [named] },
  });

  setStage('IX.9 SSH tab restored in its folder, tunnel started after connecting');
  await closeTab(MAIN);
  await expect.poll(() => tunnelOn(tunnelPort), { timeout: 15000 }).toBeFalsy();
  let confirm = await openFromPalette(NAME, 1);
  await expect(confirm.getByRole('checkbox', { name: /IX9 터널/ })).toBeChecked();
  await confirm.getByRole('button', { name: '열기', exact: true }).click();
  await expect(tabNamed(MAIN)).toHaveCount(1, { timeout: 20000 });
  await connected();
  // The app types its `cd` at the shell's first prompt, which can come after the test's own
  // first line; the file view follows the shell once it is there.
  await expect(remotePath()).toHaveAttribute('data-path', folder, { timeout: 20000 });
  await command(`printf 'IX9_PWD[%s]\\n' "$PWD"`);
  await output(`IX9_PWD[${folder}]`);
  const restoredId = await pane().getAttribute('data-connection-id');
  await expect
    .poll(async () => (await tunnelOn(tunnelPort))?.connectionId, { timeout: 20000 })
    .toBe(restoredId);
  console.log('PASS IX.9 the SSH tab reconnects in its folder and the checked tunnel starts');

  setStage('IX.9 named folder takes the SSH tab file view there');
  await page.keyboard.press('ControlOrMeta+Shift+P');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await palette.getByRole('combobox', { name: '명령 팔레트 검색' }).fill(named.name);
  const item = palette.getByRole('option', { name: new RegExp(`^${named.name}`) });
  await expect(item).toBeVisible();
  await expect(item).toContainText('/etc');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(remotePath()).toHaveAttribute('data-path', '/etc', { timeout: 20000 });
  console.log('PASS IX.9 the palette named folder opens /etc in the SSH tab file view');

  setStage('IX.9 a tunnel that cannot start goes to the activity list');
  await closeTab(MAIN);
  await expect.poll(() => tunnelOn(tunnelPort), { timeout: 15000 }).toBeFalsy();
  const holder = net.createServer();
  await new Promise((resolve) => holder.listen(tunnelPort, '127.0.0.1', resolve));
  try {
    confirm = await openFromPalette(NAME, 1);
    await confirm.getByRole('button', { name: '열기', exact: true }).click();
    await expect(tabNamed(MAIN)).toHaveCount(1, { timeout: 20000 });
    await connected();
    await page.locator('.activity-toggle').click();
    const activity = page.locator('.activity-popover');
    await expect(activity).toContainText("작업 공간 터널 'IX9 터널'을(를) 켜지 못했습니다", {
      timeout: 20000,
    });
    await page.keyboard.press('Escape');
    assert.equal(await tunnelOn(tunnelPort), undefined);
  } finally {
    await new Promise((resolve) => holder.close(resolve));
  }
  await closeTab(MAIN);
  console.log('PASS IX.9 a tunnel whose port is taken is reported in the activity list');

  // Two sessions with no saved password, side by side: one password window at a time.
  setStage('IX.9 overlapping password windows wait in turn');
  const base = (await profiles()).find((p) => p.name === MAIN);
  const plain = {
    ...base,
    id: '',
    hasSecret: false,
    favorite: false,
    groupId: null,
    tmuxSession: '',
    lastConnected: null,
  };
  for (const name of ['IX9 암호 A', 'IX9 암호 B'])
    await invoke('save_session', {
      profile: { ...plain, name },
      secretAction: 'keep',
      secret: null,
    });
  await reloadUi();
  const QUEUE = 'IX9 인증 대기';
  await invoke('named_workspace_save', {
    id: null,
    name: QUEUE,
    data: {
      v: 1,
      root: {
        type: 'split',
        dir: 'row',
        sizes: [1, 1],
        children: [group(await savedTab('IX9 암호 A')), group(await savedTab('IX9 암호 B'))],
      },
      focused: 0,
      tunnels: [],
      folders: [],
    },
  });
  confirm = await openFromPalette(QUEUE, 2);
  await confirm.getByRole('button', { name: '열기', exact: true }).click();
  const first = page.getByRole('dialog', { name: 'IX9 암호 A 인증' });
  const second = page.getByRole('dialog', { name: 'IX9 암호 B 인증' });
  await expect(first).toBeVisible({ timeout: 20000 });
  await expect(second).toHaveCount(0);
  await first.getByRole('button', { name: '취소', exact: true }).click();
  await expect(second).toBeVisible();
  await second.locator('input[type="password"]').fill(probe('PASSWORD'));
  await second.getByRole('button', { name: '연결', exact: true }).click();
  await expect(tabNamed('IX9 암호 B')).toHaveCount(1, { timeout: 20000 });
  await expect(tabNamed('IX9 암호 A')).toHaveCount(0);
  // The cancelled tab's cell is gone, so no cell may hold the focus; read B's own pane.
  await expect(
    page
      .getByRole('region', { name: 'IX9 암호 B 터미널', exact: true })
      .locator('.connection-message'),
  ).toContainText('연결됨', { timeout: 15000 });
  await closeTab('IX9 암호 B');
  console.log('PASS IX.9 two password windows: the second waits, cancelling the first shows it');

  // A tmux tab keeps no folder and attaches to the same tmux session after a restore.
  setStage('IX.9 tmux tab');
  const tmuxName = `ix9-${randomUUID().slice(0, 8)}`;
  await invoke('save_session', {
    profile: { ...plain, name: 'IX9 tmux', tmuxSession: tmuxName },
    secretAction: 'replace',
    secret: probe('PASSWORD'),
  });
  await reloadUi();
  await page
    .locator('.profile-card')
    .filter({ hasText: 'IX9 tmux' })
    .locator('.profile-target')
    .dblclick();
  await expect(tabNamed('IX9 tmux')).toHaveCount(1, { timeout: 20000 });
  await connected();
  await command(`cd '${folder}' && export IX9_MARK=kept && printf 'IX9_%s\\n' TMUX_IN`);
  await output('IX9_TMUX_IN');
  const TMUX = 'IX9 tmux 작업';
  await saveFromPalette(TMUX, async () => true);
  saved = await readSaved(TMUX);
  assert.equal(saved.data.root.tabs[0].folder, undefined, 'a tmux tab saves no folder');
  await closeTab('IX9 tmux');
  assert(asProbe(`tmux list-sessions -F '#{session_name}'`).split('\n').includes(tmuxName));
  confirm = await openFromPalette(TMUX, 1);
  await confirm.getByRole('button', { name: '열기', exact: true }).click();
  await expect(tabNamed('IX9 tmux')).toHaveCount(1, { timeout: 20000 });
  await connected();
  await command(`printf 'IX9_MARK[%s][%s]\\n' "$IX9_MARK" "$PWD"`);
  await output(`IX9_MARK[kept][${folder}]`);
  await closeTab('IX9 tmux');
  asProbe(`tmux kill-session -t '=${tmuxName}' || true`);
  console.log('PASS IX.9 a tmux tab saves no folder and reattaches to the same tmux session');

  // Saved passwords behind a locked master vault: both tabs wait for one unlock.
  setStage('IX.9 locked vault, then unlocked');
  const master = randomBytes(32).toString('base64url');
  await invoke('vault_action', {
    action: 'configure',
    password: '',
    newPassword: master,
    profileId: null,
  });
  await invoke('vault_lock');
  const VAULT = 'IX9 금고';
  await invoke('named_workspace_save', {
    id: null,
    name: VAULT,
    data: {
      v: 1,
      root: {
        type: 'split',
        dir: 'row',
        sizes: [1, 1],
        children: [group(await savedTab(MAIN)), group(await savedTab('IX9 tmux'))],
      },
      focused: 0,
      tunnels: [],
      folders: [],
    },
  });
  const before = await tabs().count();
  confirm = await openFromPalette(VAULT, 2);
  await confirm.getByRole('button', { name: '열기', exact: true }).click();
  const vault = page.getByRole('dialog', { name: '마스터 패스워드', exact: true });
  await expect(vault).toBeVisible({ timeout: 20000 });
  assert.equal(await tabs().count(), before, 'nothing opens before the vault is unlocked');
  // vault.rs rejects a second verification within 1s of the first.
  await sleep(1100);
  await vault.getByLabel('현재 마스터 패스워드', { exact: true }).fill(master);
  await vault.getByRole('button', { name: '잠금 해제', exact: true }).click();
  await expect(vault).toHaveCount(0, { timeout: 20000 });
  await expect(tabNamed(MAIN)).toHaveCount(1, { timeout: 20000 });
  await expect(tabNamed('IX9 tmux')).toHaveCount(1, { timeout: 20000 });
  const shown = await page.locator('.pane-cell .terminal-pane:not([hidden])').all();
  const placed = await Promise.all(shown.map(async (p) => ({ p, x: (await p.boundingBox()).x })));
  const [left, right] = placed.sort((a, b) => a.x - b.x).map(({ p }) => p);
  await expect(left.locator('.connection-message')).toContainText('연결됨', { timeout: 30000 });
  await expect(right.locator('.connection-message')).toContainText(`tmux ${tmuxName}`, {
    timeout: 30000,
  });
  for (const name of [MAIN, 'IX9 tmux']) await closeTab(name);
  console.log('PASS IX.9 a locked vault asks once and opens both waiting tabs after unlocking');
}
