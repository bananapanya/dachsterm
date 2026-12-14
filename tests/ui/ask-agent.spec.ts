import { expect, test, type Page } from '@playwright/test';
import type { HandoffOf } from '../../src/lib/handoff';
import type {} from './fixtures/ask-agent';
import type {} from './fixtures/kube-workspace';
import type {} from './fixtures/terminal-pane';
import { NOW, detection, ok, pod } from './fixtures/kube-data';

type Ask = HandoffOf<'askAgent'>;
const draft = {
  title: '실패한 명령 · 종료 코드 2',
  text: '명령이 실패했습니다.\n\n```text\nboom\n```',
};
const local: Ask = { kind: 'askAgent', place: { kind: 'local' }, folder: '/Users/me/app', draft };

async function send(page: Page, handoff: Ask) {
  await page.waitForFunction(() => window.__ask.ready);
  await page.evaluate((handoff) => window.__ask.send(handoff), handoff);
}
const sent = (page: Page) =>
  page.evaluate(() => window.__ask.calls.filter((c) => c.command === 'chat_send'));
const prompt = (page: Page, chat: number) =>
  page.getByRole('region', { name: `채팅 ${chat}` }).getByRole('textbox', { name: '프롬프트' });

test.describe('the chat side', () => {
  test('with no chat there, the new chat dialog opens and the draft waits in its prompt box', async ({
    page,
  }) => {
    await page.goto('/tests/ui/fixtures/ask-agent.html');
    await send(page, local);
    const dialog = page.getByRole('dialog', { name: '채팅으로 열기' });
    await expect(dialog).toContainText('이 PC · 에이전트가 작업할 폴더');
    await expect(dialog.getByRole('combobox', { name: '폴더' })).toHaveValue('/Users/me/app');
    await dialog.getByRole('button', { name: '열기' }).click();
    await expect(dialog).toBeHidden();
    await expect(prompt(page, 1)).toHaveValue(draft.text);
    await expect(prompt(page, 1)).toBeFocused();
    const started = await page.evaluate(() =>
      window.__ask.calls.filter((c) => c.command === 'chat_start_local'),
    );
    expect(started.map((c) => c.args.folder)).toEqual(['/Users/me/app']);
    // Only the user sends.
    expect(await sent(page)).toEqual([]);

    // A server chat starts in the server's folder, and a deleted session is said, not dropped.
    await send(page, { ...local, place: { kind: 'ssh', profileId: 'web' }, folder: 'C:\\x' });
    await expect(dialog).toContainText('web01 · 에이전트가 작업할 서버 폴더');
    await expect(dialog.getByRole('combobox', { name: '폴더' })).toHaveValue('');
    await dialog.getByRole('button', { name: '취소' }).click();
    await send(page, { ...local, place: { kind: 'ssh', profileId: 'gone' } });
    expect(await page.evaluate(() => window.__ask.errors)).toEqual([
      '채팅을 열 세션이 삭제되어 에이전트에게 물을 수 없습니다.',
    ]);
    await expect(dialog).toBeHidden();
  });

  test('with chats there, the user picks one or a new chat, and the draft goes after the typed text', async ({
    page,
  }) => {
    await page.goto('/tests/ui/fixtures/ask-agent.html?open');
    await expect(prompt(page, 1)).toBeEnabled();
    // The second chat could not start, so it takes nothing.
    await expect(prompt(page, 2)).toBeDisabled();
    await prompt(page, 1).fill('먼저 쓰던 글');

    await send(page, local);
    const choose = page.getByRole('dialog', { name: '에이전트에게 묻기' });
    await expect(choose).toContainText(draft.title);
    const list = choose.getByRole('list', { name: '내용을 넣을 채팅' });
    // Only the live chat on this PC: not the one that ended, not the one on another server.
    await expect(list.getByRole('button')).toHaveCount(1);
    await expect(list.getByRole('button')).toContainText('/Users/me/work');
    await expect(list.getByRole('button')).toBeFocused();
    await page.screenshot({ path: 'test-results/ask-agent-choose.png' });
    await list.getByRole('button').click();
    await expect(choose).toBeHidden();
    await expect(prompt(page, 1)).toHaveValue(`먼저 쓰던 글\n\n${draft.text}`);
    await expect(prompt(page, 1)).toBeFocused();
    expect(await page.evaluate(() => window.__ask.shown)).toEqual([1]);
    expect(await sent(page)).toEqual([]);

    // Or a new chat beside it, through the same dialog as anywhere else.
    await send(page, local);
    await choose.getByRole('button', { name: '새 채팅…' }).click();
    const fresh = page.getByRole('dialog', { name: '채팅으로 열기' });
    await fresh.getByRole('combobox', { name: '에이전트' }).selectOption('codex');
    await fresh.getByRole('button', { name: '열기' }).click();
    await expect(prompt(page, 4)).toHaveValue(draft.text);
    await expect(prompt(page, 1)).toHaveValue(`먼저 쓰던 글\n\n${draft.text}`);
    expect(await sent(page)).toEqual([]);

    // A server with an open chat of its own offers that one.
    await send(page, { ...local, place: { kind: 'ssh', profileId: 'db' } });
    await expect(choose.getByRole('list', { name: '내용을 넣을 채팅' })).toContainText('db01');
  });
});

test.describe('a failed command in the terminal', () => {
  const openTerminal = async (page: Page, handoff = true) => {
    await page.goto(`/tests/ui/fixtures/terminal-pane.html${handoff ? '?handoff' : ''}`);
    await page.waitForFunction(() => Boolean(window.__terminalPane?.session));
  };

  const fail = (page: Page) =>
    page.evaluate(() => {
      // A prompt, a command that failed with its output, and the next prompt, as a shell hook says.
      window.__terminalPane.session.terminal.write(
        '\x1b]133;A\x07$ make all\r\n\x1b]133;C\x07cc main.c\r\nmain.c:3: \x1b[31merror\x1b[0m\r\n' +
          '\x1b]133;D;2\x07\x1b]133;A\x07$ ',
      );
    });

  test('its bar offers to ask an agent where a chat can open', async ({ page }) => {
    await openTerminal(page);
    await fail(page);
    const bar = page.getByRole('button', { name: '실패한 명령 · 종료 코드 2' });
    await expect(bar).toBeVisible();
    await bar.click();
    await page.getByRole('menu', { name: '실패한 명령 메뉴' }).getByRole('menuitem').click();
    const handoffs = await page.evaluate(() => window.__terminalPane.handoffs);
    expect(handoffs).toHaveLength(1);
    const [handoff] = handoffs as Ask[];
    expect(handoff.place).toEqual({ kind: 'ssh', profileId: 'fixture' });
    expect(handoff.draft.title).toBe('실패한 명령 · 종료 코드 2');
    expect(handoff.draft.text).toContain('명령 줄:\n```text\n$ make all\n```');
    expect(handoff.draft.text).toContain('출력:\n```text\ncc main.c\nmain.c:3: error\n```');
  });

  test('a trimmed command cannot be replaced by another at the same row while its menu is open', async ({
    page,
  }) => {
    await openTerminal(page);
    await expect(page.locator('.xterm-rows')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.__terminalPane.session.terminal.rows))
      .not.toBe(24);
    await page.evaluate(() => {
      const { terminal } = window.__terminalPane.session;
      terminal.options.scrollback = 0;
      terminal.write('\x1b]133;A\x07$ false\r\n\x1b]133;C\x07\x1b]133;D;1\x07\x1b]133;A\x07$ ');
    });
    const first = page.getByRole('button', { name: '실패한 명령 · 종료 코드 1' });
    await first.click();
    const menu = page.getByRole('menu', { name: '실패한 명령 메뉴' });
    await expect(menu).toBeVisible();
    await page.evaluate(() => {
      const { terminal } = window.__terminalPane.session;
      // Trim just the first row. The next failed command now occupies row zero.
      terminal.write(
        'other\r\n\x1b]133;C\x07\x1b]133;D;2\x07\x1b]133;A\x07$ ' +
          '\r\n'.repeat(terminal.rows - 2),
      );
    });
    await expect(first).toHaveCount(0);
    await expect(page.getByRole('button', { name: '실패한 명령 · 종료 코드 2' })).toBeVisible();
    await menu.getByRole('menuitem').click();
    expect(await page.evaluate(() => window.__terminalPane.handoffs)).toEqual([]);
    await expect(page.locator('.connection-message')).toContainText('더는 화면 기록에 없습니다');
  });

  test('without a receiver the bar is only a mark', async ({ page }) => {
    await openTerminal(page, false);
    await fail(page);
    await expect(page.locator('.command-failed')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /실패한 명령/ })).toHaveCount(0);
  });
});

test.describe('Kubernetes', () => {
  const crashing = pod('api-1', {
    containers: [
      {
        name: 'app',
        ready: false,
        restarts: 2,
        waiting: 'CrashLoopBackOff',
        terminated: '',
        lastReason: 'OOMKilled',
        lastFinished: '2026-11-08T11:59:00Z',
        lastExitCode: 137,
      },
    ],
  });
  const events = {
    state: { kind: 'ready' as const },
    data: {
      kind: 'events' as const,
      items: [
        {
          eventType: 'Warning',
          reason: 'BackOff',
          count: 3,
          time: '2026-11-08T11:58:00Z',
          message: 'Back-off restarting failed container',
        },
      ],
    },
  };
  const overview = {
    state: { kind: 'ready' as const },
    data: {
      kind: 'overview' as const,
      namespace: 'web',
      name: 'api-2',
      uid: 'u2',
      phase: 'Running',
      reason: '',
      message: '',
      node: 'n1',
      podIp: '',
      hostIp: '',
      qosClass: '',
      created: '2026-11-08T10:00:00Z',
      deleting: false,
      ownerKind: '',
      ownerName: '',
      defaultContainer: '',
      labels: {},
      initContainers: [],
      containers: [
        {
          name: 'app',
          image: 'api:1',
          ready: true,
          restarts: 0,
          state: 'running' as const,
          reason: '',
          message: '',
          exitCode: null,
          startedAt: '',
          finishedAt: '',
          containerId: '',
          last: null,
          cpuRequest: null,
          memoryRequest: null,
          cpuLimit: null,
          memoryLimit: null,
        },
      ],
    },
  };
  const logs = {
    state: { kind: 'ready' as const },
    text: 'starting\npanic: out of memory\nexit\n',
    previous: false,
    previousMissing: false,
    truncated: false,
  };

  const open = async (page: Page, query: string) => {
    await page.clock.install({ time: NOW });
    await page.addInitScript(
      ([state]) => {
        window.__kube = state as Window['__kube'];
      },
      [
        {
          detections: [detection],
          copyResult: { typed: 'wait' },
          persist: true,
          snapshots: { pods: ok({ kind: 'pods', items: [crashing, pod('api-2')] }) },
          podAnswers: { detail: { events, overview }, logs },
          calls: [],
          copied: [],
          terminals: [],
        },
      ],
    );
    await page.goto(`/tests/ui/fixtures/kube-workspace.html${query}`);
  };
  const handoffs = (page: Page) => page.evaluate(() => (window.__kube.handoffs ?? []) as Ask[]);
  const problemRow = (page: Page) =>
    page.getByRole('region', { name: '문제 파드' }).getByRole('button', { name: /web\/api-1/ });

  test('a problem row asks with the containers and the events read for it', async ({ page }) => {
    await open(page, '?handoff');
    await page.getByRole('tab', { name: /문제 목록/ }).click();
    await problemRow(page).click({ button: 'right' });
    await page.getByRole('menu', { name: '문제 메뉴' }).getByRole('menuitem').click();
    await expect.poll(async () => (await handoffs(page)).length).toBe(1);
    const [handoff] = await handoffs(page);
    expect(handoff.place).toEqual({ kind: 'ssh', profileId: 'profile' });
    expect(handoff.draft.title).toBe('문제 파드 · web/api-1');
    expect(handoff.draft.text).toContain('컨텍스트: prod\n대상: web/api-1');
    expect(handoff.draft.text).toContain('app: 대기 CrashLoopBackOff · 재시작 2');
    expect(handoff.draft.text).toContain('Warning BackOff (x3): Back-off restarting');
    const detail = await page.evaluate(() =>
      window.__kube.calls.filter((c) => c.command === 'kube_detail'),
    );
    expect(detail.map((c) => c.args.kind)).toEqual(['events']);
  });

  test('the tree offers it on problem pods only', async ({ page }) => {
    await open(page, '?handoff');
    const row = (name: string) => page.getByRole('treeitem').filter({ hasText: name });
    await row('api-2').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '에이전트에게 묻기…' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await row('api-1').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '에이전트에게 묻기…' }).click();
    await expect.poll(async () => (await handoffs(page)).length).toBe(1);
    expect((await handoffs(page))[0].draft.text).toContain('문제: 문제 파드 · CrashLoopBackOff');
  });

  test('a picked log line goes with the pod and container', async ({ page }) => {
    await open(page, '?handoff');
    const row = page.getByRole('treeitem').filter({ hasText: 'api-2' });
    await row.click();
    await page.keyboard.press('Enter');
    const log = page.locator('.kube-panel').getByLabel('로그', { exact: true });
    await expect(log).toContainText('panic: out of memory');
    await log.getByText('panic: out of memory').click({ button: 'right' });
    await page.getByRole('menu', { name: '로그 메뉴' }).getByRole('menuitem').click();
    const [handoff] = await handoffs(page);
    expect(handoff.draft.title).toBe('로그 1줄 · web/api-2 app');
    expect(handoff.draft.text).toContain('로그:\n```text\npanic: out of memory\n```');
  });

  test('the cause view and a search result ask with what they show', async ({ page }) => {
    await open(page, '?handoff');
    await page.getByRole('treeitem').filter({ hasText: 'api-1' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /상세/ }).click();
    const cause = page.locator('.kube-cause');
    await expect(cause).toContainText('Back-off restarting failed container');
    await expect(cause.getByLabel('장애 원인 로그', { exact: true })).toContainText('panic');
    await cause.getByRole('heading', { name: '사유' }).click({ button: 'right' });
    await page.getByRole('menu', { name: '원인 메뉴' }).getByRole('menuitem').click();
    const [why] = await handoffs(page);
    expect(why.draft.title).toMatch(/^파드 원인 · web\//);
    expect(why.draft.text).toContain('Warning BackOff (x3)');
    expect(why.draft.text).toContain('panic: out of memory\nexit\n```');

    await page.getByRole('tab', { name: '로그 검색', exact: true }).click();
    await page.getByLabel('키워드', { exact: true }).fill('panic');
    await page.getByRole('button', { name: '검색', exact: true }).click();
    await page.waitForFunction(() => window.__kube.emitSearch);
    await page.evaluate(() => {
      const source = { namespace: 'web', pod: 'api-1', container: 'app', previous: false };
      const time = '2026-11-08T12:00:01.123456789Z';
      window.__kube.emitSearch!({ type: 'started', jobs: 1, omittedPods: 0 });
      window.__kube.emitSearch!({
        type: 'lines',
        source,
        lines: [{ time, text: 'panic: out of memory', clipped: false }],
      });
    });
    const rows = page.locator('.kube-search-body [role="row"]');
    await rows.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: '에이전트에게 묻기…' }).click();
    const found = (await handoffs(page))[1];
    expect(found.draft.title).toBe('로그 1줄 · web/api-1 app');
    expect(found.draft.text).toContain('panic: out of memory');
  });

  for (const [name, query] of [
    ['without a receiver', ''],
    ['for a cluster from this PC', '?handoff&local'],
  ])
    test(`nothing is offered ${name}`, async ({ page }) => {
      await open(page, query);
      await page.getByRole('tab', { name: /문제 목록/ }).click();
      await problemRow(page).click({ button: 'right' });
      await expect(page.getByRole('menu', { name: '문제 메뉴' })).toHaveCount(0);
      await page.getByRole('tab', { name: '트리', exact: true }).click();
      await page.getByRole('treeitem').filter({ hasText: 'api-1' }).click({ button: 'right' });
      await expect(page.getByRole('menu', { name: '파드 메뉴' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: '에이전트에게 묻기…' })).toHaveCount(0);
    });
});
