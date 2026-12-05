import { expect, test, type Page } from '@playwright/test';
import type { Capture, NamedWorkspace, SavedWorkspace } from '../../src/app/workspaceSnapshot';
import type { TunnelConfig } from '../../src/features/tunnels/tunnelConfig';
import type { NamedWorkspaceFixture } from './fixtures/named-workspace';

async function show(page: Page, fixture: NamedWorkspaceFixture) {
  await page.addInitScript((value) => {
    window.__namedWorkspace = value;
  }, fixture);
  await page.goto('/tests/ui/fixtures/named-workspace.html');
}
const calls = (page: Page) => page.evaluate(() => window.__namedWorkspaceCalls);

const tunnel = (id: string, more: Partial<TunnelConfig> = {}): TunnelConfig => ({
  id,
  profileId: 'p1',
  name: `db-${id}`,
  kind: 'local',
  port: 8080,
  host: 'db',
  targetPort: 5432,
  autoStart: false,
  ...more,
});
const capture: Capture = {
  data: {
    v: 1,
    root: {
      type: 'group',
      active: 0,
      tabs: [{ kind: 'saved', profileId: 'p1', label: 'prod-web', folder: '/srv/app' }],
    },
    focused: 0,
    tunnels: [],
    folders: [],
  },
  tabs: [
    { kind: 'saved', profileId: 'p1', label: 'prod-web', folder: '/srv/app' },
    { kind: 'local', targetId: 'pwsh', label: 'PowerShell 7' },
    {
      kind: 'chat',
      place: { kind: 'ssh', profileId: 'p1' },
      label: 'prod-web',
      folder: '/srv/app',
      program: 'claude',
    },
  ],
  unsaved: { file: 2, game: 1 },
  overflow: 0,
  tunnels: [
    { config: tunnel('t1'), label: 'db-t1' },
    { config: tunnel('t2', { kind: 'remote', port: 9000 }), label: 'db-t2' },
  ],
  autoStart: [{ config: tunnel('t3', { autoStart: true }), label: 'cache' }],
};

test.describe('save window', () => {
  test('lists what it keeps and leaves out, with running tunnels checked', async ({ page }) => {
    await show(page, { view: 'save', capture, entries: [] });
    const dialog = page.getByRole('dialog', { name: '작업 공간으로 저장' });
    const tabs = dialog.getByRole('region', { name: '저장할 탭' });
    await expect(tabs.getByRole('heading')).toHaveText('저장할 탭 3개');
    await expect(tabs.getByRole('listitem')).toHaveText([
      'prod-web · /srv/app',
      'PowerShell 7',
      '채팅 · prod-web · /srv/app',
    ]);
    await expect(dialog).toContainText(
      '저장하지 않는 탭: 파일 2개 · 게임 1개 — 터미널·채팅 탭만 저장합니다.',
    );
    await expect(dialog).toContainText('연결 시 자동 시작: cache');
    await expect(dialog).toContainText('비밀번호와 입력한 명령은 저장하지 않습니다.');
    const first = dialog.getByRole('checkbox', { name: 'db-t1 · 내 PC 8080 → db:5432' });
    const second = dialog.getByRole('checkbox', { name: 'db-t2 · 서버 9000 → db:5432' });
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
    await second.uncheck();
    const save = dialog.getByRole('button', { name: '저장', exact: true });
    await expect(save).toBeDisabled();
    await dialog.getByLabel('이름').fill('  운영 배포  ');
    await save.click();
    expect(await calls(page)).toEqual([['save', '운영 배포', null, ['t1']]]);
  });

  test('asks once more before replacing a workspace of the same name', async ({ page }) => {
    await show(page, {
      view: 'save',
      capture,
      entries: [{ id: 'w1', name: '운영', updated: 1 }],
      initialName: '운영',
    });
    const dialog = page.getByRole('dialog', { name: '작업 공간으로 저장' });
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      '같은 이름의 작업 공간이 있습니다. 덮어쓰면 탭과 배치가 바뀌고 이름 붙인 폴더는 남습니다.',
    );
    expect(await calls(page)).toEqual([]);
    await dialog.getByRole('button', { name: '덮어쓰기' }).click();
    expect(await calls(page)).toEqual([['save', '운영', 'w1', ['t1', 't2']]]);
  });

  test('Enter while composing a Korean syllable does not submit', async ({ page }) => {
    await show(page, { view: 'save', capture, entries: [] });
    const input = page.getByRole('dialog').getByLabel('이름');
    const prevented = (isComposing: boolean) =>
      input.evaluate((el, composing) => {
        const event = new KeyboardEvent('keydown', {
          key: 'Enter',
          isComposing: composing,
          bubbles: true,
          cancelable: true,
        });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      }, isComposing);
    expect(await prevented(true)).toBe(true);
    expect(await prevented(false)).toBe(false);
  });

  test('says there is nothing to save and cannot save', async ({ page }) => {
    await show(page, {
      view: 'save',
      capture: { ...capture, data: null, tabs: [], tunnels: [], autoStart: [] },
      entries: [],
      initialName: '빈',
    });
    const dialog = page.getByRole('dialog', { name: '작업 공간으로 저장' });
    await expect(dialog.getByRole('alert')).toHaveText('저장할 터미널·채팅 탭이 없습니다.');
    await expect(dialog.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  });
});

const saved: SavedWorkspace = {
  v: 1,
  root: {
    type: 'split',
    dir: 'row',
    sizes: [1, 1],
    children: [
      {
        type: 'group',
        active: 0,
        tabs: [
          { kind: 'saved', profileId: 'p1', label: 'prod-web', folder: '/srv/app' },
          { kind: 'saved', profileId: 'gone1', label: 'prod-old' },
          { kind: 'saved', profileId: 'gone2', label: 'db-legacy' },
        ],
      },
      {
        type: 'group',
        active: 0,
        tabs: [
          { kind: 'local', targetId: 'pwsh', label: 'PowerShell 7', folder: 'C:\\work' },
          {
            kind: 'chat',
            place: { kind: 'ssh', profileId: 'p1' },
            label: 'prod-web',
            folder: '/srv/app',
            program: 'claude',
          },
          { kind: 'chat', place: { kind: 'local' }, label: '이 PC', folder: '', program: 'codex' },
        ],
      },
    ],
  },
  focused: 1,
  tunnels: ['t1', 'deleted'],
  folders: [],
};
type OpenFixture = Extract<NamedWorkspaceFixture, { view: 'open' }>;
const openFixture = (more: Partial<OpenFixture> = {}): OpenFixture => ({
  view: 'open',
  name: '운영',
  saved,
  profiles: [{ id: 'p1', name: 'prod-web' }],
  locals: [{ id: 'pwsh', name: 'PowerShell 7', kind: 'shell', follow: 'typed' }],
  configs: [tunnel('t1')],
  existing: 3,
  ...more,
});

test.describe('open window', () => {
  test('says what it opens, skips and keeps; chats start unchecked, tunnels checked', async ({
    page,
  }) => {
    await show(page, openFixture());
    const dialog = page.getByRole('dialog', { name: '작업 공간 열기 · 운영' });
    const tabs = dialog.getByRole('region', { name: '열 탭' });
    await expect(tabs.getByRole('heading')).toHaveText('열 탭 2개');
    await expect(tabs.getByRole('listitem')).toHaveText([
      'prod-web · /srv/app',
      'PowerShell 7 · C:\\work',
    ]);
    await expect(dialog).toContainText('삭제된 세션 2개(prod-old, db-legacy)는 건너뜁니다.');
    await expect(dialog).toContainText('지워졌거나 세션 탭이 없는 터널 1개는 켜지 않습니다.');
    await expect(dialog).toContainText('지금 열린 탭 3개는 닫지 않고 첫 칸에 둡니다.');
    await expect(dialog).toContainText('첫 프롬프트에 저장한 폴더로 가는 cd 한 줄만 입력합니다.');
    const chats = dialog.getByRole('checkbox', { name: /채팅 2개를 새 대화로 시작/ });
    await expect(chats).not.toBeChecked();
    const tunnelBox = dialog.getByRole('checkbox', { name: 'db-t1 · 내 PC 8080 → db:5432' });
    await expect(tunnelBox).toBeChecked();
    // Open is the default choice: Enter opens with what is checked.
    await expect(dialog.getByRole('button', { name: '열기' })).toBeFocused();
    await page.keyboard.press('Enter');
    expect(await calls(page)).toEqual([['open', { chats: false, tunnels: ['t1'], agents: true }]]);
    expect(await page.evaluate(() => window.__namedWorkspaceClosed)).toBe(true);
  });

  test('passes the chats and tunnels as chosen', async ({ page }) => {
    await show(page, openFixture({ existing: 0 }));
    const dialog = page.getByRole('dialog', { name: '작업 공간 열기 · 운영' });
    await expect(dialog).not.toContainText('지금 열린 탭');
    await dialog.getByRole('checkbox', { name: /채팅 2개/ }).check();
    await dialog.getByRole('checkbox', { name: /db-t1/ }).uncheck();
    await dialog.getByRole('button', { name: '열기' }).click();
    expect(await calls(page)).toEqual([['open', { chats: true, tunnels: [], agents: true }]]);
    // Without an agent in its tabs, the window does not ask about agents.
    await expect(dialog.getByRole('checkbox', { name: /이어 하기/ })).toHaveCount(0);
  });

  test('continues agents as the settings say, and can leave them out', async ({ page }) => {
    const agent = { program: 'claude' as const, session: '0b6c1f2e-8d3a-4c5b-9e7f-1a2b3c4d5e6f' };
    const withAgents: SavedWorkspace = {
      v: 2,
      root: {
        type: 'group',
        active: 0,
        tabs: [
          { kind: 'saved', profileId: 'p1', label: 'prod-web', folder: '/srv/app', agent },
          { kind: 'local', targetId: 'pwsh', label: 'PowerShell 7', agent: { program: 'codex' } },
        ],
      },
      focused: 0,
      tunnels: [],
      folders: [],
    };
    await show(page, openFixture({ saved: withAgents, existing: 0 }));
    const dialog = page.getByRole('dialog', { name: '작업 공간 열기 · 운영' });
    const agents = dialog.getByRole('checkbox', { name: /에이전트 2개 이어 하기/ });
    await expect(agents).toBeChecked();
    await agents.uncheck();
    await dialog.getByRole('button', { name: '열기' }).click();
    expect(await calls(page)).toEqual([['open', { chats: false, tunnels: [], agents: false }]]);
    // With "continue agents" off in the settings, the box starts unchecked.
    await page.evaluate(() => localStorage.setItem('dachsterm.lastWork.agents', 'false'));
    await page.reload();
    await expect(page.getByRole('checkbox', { name: /에이전트 2개 이어 하기/ })).not.toBeChecked();
  });

  test('cannot open when everything is skipped', async ({ page }) => {
    await show(page, openFixture({ profiles: [], locals: [] }));
    const dialog = page.getByRole('dialog', { name: '작업 공간 열기 · 운영' });
    await expect(dialog.getByRole('alert')).toHaveText('열 탭이 없습니다. 건너뛴 것만 남았습니다.');
    await expect(dialog.getByRole('button', { name: '열기' })).toBeDisabled();
    await expect(dialog).toContainText('이 PC에 없는 셸 1개(PowerShell 7)는 건너뜁니다.');
  });

  test('shows why a workspace cannot be read', async ({ page }) => {
    await show(
      page,
      openFixture({
        saved: null,
        problem: "작업 공간 '운영'의 데이터가 손상되었습니다. 삭제한 뒤 다시 저장하세요.",
      }),
    );
    const dialog = page.getByRole('dialog', { name: '작업 공간 열기 · 운영' });
    await expect(dialog.getByRole('alert')).toContainText('데이터가 손상되었습니다');
    await dialog.getByRole('button', { name: '닫기' }).last().click();
    expect(await page.evaluate(() => window.__namedWorkspaceClosed)).toBe(true);
  });
});

const workspace = (id: string, name: string): NamedWorkspace => ({
  id,
  name,
  updated: 1_764_000_000,
  data: {
    ...saved,
    folders: [
      { name: '로그', place: { kind: 'saved', profileId: 'p1' }, path: '/var/log' },
      { name: '작업', place: { kind: 'local', targetId: 'pwsh' }, path: 'C:\\work' },
    ],
  },
});
const listFixture = (): NamedWorkspaceFixture => ({
  view: 'list',
  entries: [
    { id: 'w1', name: '개발', updated: 1_764_000_000 },
    { id: 'w2', name: '망가짐', updated: 1_764_000_000 },
    { id: 'w3', name: '운영', updated: 1_764_000_000 },
  ],
  details: {
    w1: workspace('w1', '개발'),
    w2: "작업 공간 '망가짐'의 데이터가 손상되었습니다. 삭제한 뒤 다시 저장하세요.",
    w3: workspace('w3', '운영'),
  },
});

test.describe('list window', () => {
  test('says how to save one when there is none', async ({ page }) => {
    await show(page, { view: 'list', entries: [], details: {} });
    const dialog = page.getByRole('dialog', { name: '작업 공간' });
    await expect(dialog).toContainText(
      '저장한 작업 공간이 없습니다. 팔레트의 지금 배치를 작업 공간으로 저장…으로 저장하세요.',
    );
  });

  test('shows the chosen one, opens it and drops a named folder', async ({ page }) => {
    await show(page, listFixture());
    const dialog = page.getByRole('dialog', { name: '작업 공간' });
    await expect(dialog.getByRole('radio', { name: /개발/ })).toBeChecked();
    const contents = dialog.getByRole('region', { name: '작업 공간 내용' });
    await expect(contents).toContainText('탭 6개 · 이름 붙인 폴더 2개');
    await contents.getByRole('button', { name: '로그 폴더 빼기' }).click();
    await expect(contents).toContainText('탭 6개 · 이름 붙인 폴더 1개');
    await dialog.getByRole('button', { name: '열기' }).click();
    expect(await calls(page)).toEqual([
      ['removeFolder', 'w1', '/var/log'],
      ['open', 'w1'],
    ]);
  });

  test('renames in place and refuses a name in use', async ({ page }) => {
    await show(page, listFixture());
    const dialog = page.getByRole('dialog', { name: '작업 공간' });
    await dialog.getByRole('button', { name: '이름 바꾸기…' }).click();
    const input = dialog.getByLabel('새 이름');
    await expect(input).toHaveValue('개발');
    await input.fill('운영');
    await dialog.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('같은 이름의 작업 공간이 있습니다.');
    await input.fill('');
    await dialog.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('이름은 1~60자로 입력하세요.');
    await input.fill('스테이징');
    await dialog.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
    await expect(dialog.getByRole('radio', { name: /스테이징/ })).toBeChecked();
    await expect(input).toHaveCount(0);
  });

  test('asks before deleting, and a damaged one can only be deleted', async ({ page }) => {
    await show(page, listFixture());
    const dialog = page.getByRole('dialog', { name: '작업 공간' });
    await dialog.getByRole('radio', { name: /망가짐/ }).check();
    await expect(dialog.getByRole('alert')).toHaveText(
      "작업 공간 '망가짐'의 데이터가 손상되었습니다. 삭제한 뒤 다시 저장하세요.",
    );
    await expect(dialog.getByRole('button', { name: '열기' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: '이름 바꾸기…' })).toBeDisabled();
    await dialog.getByRole('button', { name: '삭제…' }).click();
    await expect(
      dialog.getByText("'망가짐' 작업 공간을 삭제할까요? 열린 탭은 닫히지 않습니다."),
    ).toBeVisible();
    await dialog.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(dialog.getByRole('radio')).toHaveCount(2);
    expect(await calls(page)).toEqual([['remove', 'w2']]);
  });
});

test.describe('workspace folder window', () => {
  const folder = (more: { path?: string; fail?: string } = {}): NamedWorkspaceFixture => ({
    view: 'folder',
    workspace: '운영',
    place: 'prod-web',
    path: '/srv/app/logs',
    ...more,
  });

  test('names the folder after its last part and adds it', async ({ page }) => {
    await show(page, folder());
    const dialog = page.getByRole('dialog', { name: '작업 공간 폴더 추가' });
    await expect(dialog).toContainText('작업 공간 · 운영');
    await expect(dialog).toContainText('위치prod-web');
    await expect(dialog).toContainText('경로/srv/app/logs');
    const name = dialog.getByLabel('이름');
    await expect(name).toHaveValue('logs');
    await expect(name).toBeFocused();
    await name.fill('  앱 로그 ');
    await name.press('Enter');
    expect(await calls(page)).toEqual([['addFolder', '앱 로그']]);
    expect(await page.evaluate(() => window.__namedWorkspaceClosed)).toBe(true);
  });

  test('keeps the window with the reason when the name or the save fails', async ({ page }) => {
    await show(page, folder({ path: 'C:\\work', fail: '작업 공간을 찾을 수 없습니다.' }));
    const dialog = page.getByRole('dialog', { name: '작업 공간 폴더 추가' });
    const name = dialog.getByLabel('이름');
    await expect(name).toHaveValue('work');
    await name.fill('');
    await dialog.getByRole('button', { name: '추가' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('이름은 1~60자로 입력하세요.');
    await name.fill('작업');
    await dialog.getByRole('button', { name: '추가' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('작업 공간을 찾을 수 없습니다.');
    expect(await page.evaluate(() => window.__namedWorkspaceClosed)).toBe(false);
  });
});
