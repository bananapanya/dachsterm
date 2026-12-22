import { expect, test, type Page } from '@playwright/test';
import type { ChatEvent } from '../../src/features/chat/chatState';
import type {} from './fixtures/chat';

// Reading and finding in a long conversation, and the prompt box's memory (AC.12).

const emit = (page: Page, events: ChatEvent[]) =>
  page.evaluate((list) => window.__chatEmit(list), events);

async function open(page: Page) {
  await page.goto('/tests/ui/fixtures/chat.html');
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  await emit(page, [{ kind: 'started', session: 's', model: 'claude-opus-5-5', cwd: '' }]);
}

/** A conversation read back from a log: `count` finished turns of one message and one reply. */
const turns = (count: number): ChatEvent[] =>
  Array.from({ length: count }, (_, i): ChatEvent[] => [
    { kind: 'userText', text: `질문 ${i + 1}` },
    { kind: 'text', text: `답변 ${i + 1}` },
    { kind: 'turnFinished', ok: true, detail: null },
  ]).flat();

const thread = (page: Page) => page.locator('.chat-thread');
const entries = (page: Page) => page.locator('.chat-column > li');
/** How far the thread is from its end, in pixels. */
const fromEnd = (page: Page) =>
  thread(page).evaluate((view) => view.scrollHeight - view.scrollTop - view.clientHeight);

test('a long conversation draws its newest part and the rest on request', async ({ page }) => {
  await open(page);
  await emit(page, turns(130));
  await expect(page.getByText('답변 130', { exact: true })).toBeInViewport();
  await expect(entries(page)).toHaveCount(200);
  await expect(page.getByText('질문 30', { exact: true })).toHaveCount(0);

  // Going back keeps what was being read where it was, with the older entries above it. The
  // button is pressed without the pointer, which would scroll to it first.
  const top = page.getByText('질문 40', { exact: true });
  await top.scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: '최신으로' })).toBeVisible();
  const before = (await top.boundingBox())!.y;
  await page.getByRole('button', { name: '이전 대화 60개 더 보기' }).dispatchEvent('click');
  await expect(entries(page)).toHaveCount(260);
  await expect(page.getByRole('button', { name: /더 보기/ })).toHaveCount(0);
  await expect.poll(async () => Math.abs((await top.boundingBox())!.y - before)).toBeLessThan(2);
  await expect(page.getByText('질문 1', { exact: true })).toHaveCount(1);

  // Back at the end, the window follows the newest entries again.
  await page.getByRole('button', { name: '최신으로' }).click();
  await expect(page.getByText('답변 130', { exact: true })).toBeInViewport();
  await expect(entries(page)).toHaveCount(200);
  // Scrolling to the very top asks for the older entries by itself, and stays on what was there.
  const first = page.getByText('질문 31', { exact: true });
  const was = await thread(page).evaluate((view) => {
    view.scrollTop = 0;
    const entry = view.querySelector('.chat-column > li');
    return entry!.getBoundingClientRect().top;
  });
  await expect(entries(page)).toHaveCount(260);
  await expect.poll(async () => Math.abs((await first.boundingBox())!.y - was)).toBeLessThan(2);
});

test('going to the top from the end brings older entries in above what was there', async ({
  page,
}) => {
  await open(page);
  await emit(page, turns(130));
  await expect(page.getByText('답변 130', { exact: true })).toBeInViewport();
  // Straight from following the end: the entries drawn in above must not be taken for new
  // output and pull the view back down.
  const first = page.getByText('질문 31', { exact: true });
  const was = await thread(page).evaluate((view) => {
    view.scrollTop = 0;
    return view.querySelector('.chat-column > li')!.getBoundingClientRect().top;
  });
  await expect(entries(page)).toHaveCount(260);
  await expect.poll(async () => Math.abs((await first.boundingBox())!.y - was)).toBeLessThan(2);
  await expect(page.getByRole('button', { name: '최신으로' })).toBeVisible();
});

test('the view stays where the reader is and offers the way back to new output', async ({
  page,
}) => {
  await open(page);
  await emit(page, turns(20));
  const latest = page.getByRole('button', { name: /최신으로/ });
  await expect(latest).toHaveCount(0);
  await expect.poll(() => fromEnd(page)).toBeLessThan(2);

  await thread(page).evaluate((view) => (view.scrollTop = 0));
  await expect(latest).toHaveText('최신으로');
  await expect(page.getByRole('list', { name: '대화' })).toHaveAttribute('aria-live', 'off');
  await emit(page, [
    { kind: 'userText', text: '질문 21' },
    { kind: 'textDelta', text: '새 답변' },
  ]);
  await expect(latest).toHaveText('새 내용 · 최신으로');
  expect(await thread(page).evaluate((view) => view.scrollTop)).toBe(0);

  await latest.click();
  await expect(latest).toHaveCount(0);
  await expect(page.getByText('새 답변')).toBeInViewport();
  // Following again: more of the reply keeps the end in view.
  await emit(page, [{ kind: 'textDelta', text: '\n\n'.padEnd(600, '줄 ') + '\n\n끝줄' }]);
  await expect(page.getByText('끝줄')).toBeInViewport();
  await expect(latest).toHaveCount(0);
  await expect(page.getByRole('list', { name: '대화' })).toHaveAttribute('aria-live', 'polite');
});

test('a pane hidden behind another tab is still at the end when shown again', async ({ page }) => {
  await open(page);
  await emit(page, turns(20));
  await expect.poll(() => fromEnd(page)).toBeLessThan(2);
  const cell = page.locator('#root > div');
  await cell.evaluate((node) => ((node as HTMLElement).hidden = true));
  await emit(page, turns(3));
  await cell.evaluate((node) => ((node as HTMLElement).hidden = false));
  await expect(page.getByText('답변 3', { exact: true }).last()).toBeInViewport();
  await expect.poll(() => fromEnd(page)).toBeLessThan(2);
  await expect(page.getByRole('button', { name: /최신으로/ })).toHaveCount(0);
});

test('find goes through the whole conversation from the newest match', async ({ page }) => {
  await open(page);
  await emit(page, [
    { kind: 'userText', text: '바늘 하나' },
    { kind: 'toolStarted', id: 't1', name: 'Bash', summary: 'cat notes.txt', edit: null, body: '' },
    { kind: 'toolFinished', id: 't1', ok: true, output: 'first line\nNEEDLE in the output' },
    { kind: 'text', text: '찾았습니다.' },
    { kind: 'turnFinished', ok: true, detail: null },
    ...turns(130),
    { kind: 'userText', text: 'needle 둘' },
    { kind: 'text', text: '마지막 needle 답' },
    { kind: 'turnFinished', ok: true, detail: null },
  ]);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  await prompt.focus();
  await page.keyboard.press('ControlOrMeta+f');
  const box = page.getByRole('textbox', { name: '대화에서 찾기' });
  await expect(box).toBeFocused();
  const count = page.getByRole('search', { name: '대화에서 찾기' }).getByRole('status');

  await box.fill('없는말');
  await expect(count).toHaveText('결과 없음');
  await expect(page.getByRole('button', { name: '다음 결과' })).toBeDisabled();

  // Case is ignored; the newest match is shown first and marked.
  await box.fill('NEEDLE');
  await expect(count).toHaveText('3 / 3');
  const found = page.locator('.chat-column > li[data-found]');
  await expect(found).toContainText('마지막 needle 답');
  await box.press('Shift+Enter');
  await expect(count).toHaveText('2 / 3');
  await expect(found).toContainText('needle 둘');

  // The oldest match is in a part not drawn, inside folded tool output: both open for it.
  await expect(page.getByText('NEEDLE in the output')).toHaveCount(0);
  await box.press('Shift+Enter');
  await expect(count).toHaveText('1 / 3');
  await expect(page.getByText('NEEDLE in the output')).toBeInViewport();
  await expect(found).toContainText('cat notes.txt');
  // Past the oldest it comes round to the newest.
  await page.getByRole('button', { name: '이전 결과' }).click();
  await expect(count).toHaveText('3 / 3');
  await expect(page.getByText('마지막 needle 답')).toBeInViewport();
  await box.press('Enter');
  await expect(count).toHaveText('1 / 3');
  await page.screenshot({ path: 'test-results/chat-find.png' });

  // The words found are marked where the engine can (CSS highlights).
  const marked = await page.evaluate(() =>
    typeof CSS !== 'undefined' && 'highlights' in CSS
      ? (CSS.highlights.get('chat-find')?.size ?? 0)
      : null,
  );
  if (marked !== null) expect(marked).toBeGreaterThan(0);

  await box.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(found).toHaveCount(0);
  await expect(prompt).toBeFocused();
  // The tab menu's entry opens the same box.
  await page.evaluate(() => window.__chatFind());
  await expect(page.getByRole('textbox', { name: '대화에서 찾기' })).toBeFocused();
});

test('arrow keys bring back messages sent before', async ({ page }) => {
  await open(page);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  for (const text of ['첫 요청', '둘째 요청']) {
    await prompt.fill(text);
    await prompt.press('Enter');
    await expect(prompt).toHaveValue('');
    await emit(page, [{ kind: 'turnFinished', ok: true, detail: null }]);
  }
  await prompt.press('ArrowUp');
  await expect(prompt).toHaveValue('둘째 요청');
  await prompt.press('ArrowUp');
  await expect(prompt).toHaveValue('첫 요청');
  await prompt.press('ArrowUp');
  await expect(prompt).toHaveValue('첫 요청');
  await prompt.press('ArrowDown');
  await expect(prompt).toHaveValue('둘째 요청');
  await prompt.press('ArrowDown');
  await expect(prompt).toHaveValue('');

  // Words being typed are not replaced: the keys move the caret there.
  await prompt.fill('쓰는 중');
  await prompt.press('ArrowUp');
  await expect(prompt).toHaveValue('쓰는 중');
  // A recalled message can be changed and sent as a new one.
  await prompt.fill('');
  await prompt.press('ArrowUp');
  await prompt.pressSequentially(' 다시');
  await prompt.press('Enter');
  await expect(page.getByRole('list', { name: '대화' })).toContainText('둘째 요청 다시');
});

test('a code block of a finished reply is copied with its button', async ({ page }) => {
  await open(page);
  await emit(page, [
    { kind: 'userText', text: '명령 알려 줘' },
    { kind: 'textDelta', text: '```sh\nnpm run build\n```' },
  ]);
  // Not while the reply is being written: the block is drawn again with every piece.
  await expect(page.locator('.chat-markdown pre')).toContainText('npm run build');
  await expect(page.locator('.markdown-copy')).toHaveCount(0);
  await emit(page, [
    { kind: 'text', text: '```sh\nnpm run build\n```\n\n끝.' },
    { kind: 'turnFinished', ok: true, detail: null },
  ]);
  const copy = page.locator('.chat-markdown pre .markdown-copy');
  await page.locator('.chat-markdown pre').hover();
  await copy.click();
  await expect(copy).toHaveText('복사됨');
  const written = await page.evaluate(() =>
    window.__chat.calls.filter((c) => c.command === 'clipboard_write_text').map((c) => c.args),
  );
  expect(written).toEqual([{ text: 'npm run build\n' }]);
});

test('a turn that runs long says for how long', async ({ page }) => {
  await page.clock.install();
  await open(page);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  await prompt.fill('오래 걸리는 일');
  await prompt.press('Enter');
  const busy = page.locator('.chat-step.running');
  await expect(busy).toHaveText('작업 중…');
  await page.clock.runFor(7000);
  await expect(busy).toContainText(/작업 중… \d초/);
  await emit(page, [{ kind: 'turnFinished', ok: true, detail: null }]);
  await expect(busy).toHaveCount(0);
});

test('an approval answered where this chat did not see it stops waiting', async ({ page }) => {
  await open(page);
  await emit(page, [
    { kind: 'userText', text: '테스트 돌려 줘' },
    { kind: 'toolStarted', id: 't1', name: 'Bash', summary: 'npm test', edit: null, body: '' },
    {
      kind: 'approvalAsked',
      request: 'r1',
      call: 't1',
      tool: 'Bash',
      summary: 'npm test',
      detail: '',
      edit: null,
      plan: '',
      questions: [],
    },
    // A second call beside it leaves the first running and its question open.
    { kind: 'toolStarted', id: 't2', name: 'Read', summary: '/a.txt', edit: null, body: '' },
  ]);
  await expect(page.getByRole('button', { name: '이번만 허용' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Bash/ })).toContainText('실행 중');
  await emit(page, [{ kind: 'toolFinished', id: 't1', ok: true, output: 'ok' }]);
  await expect(page.getByRole('button', { name: '이번만 허용' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: '대화' })).toContainText('허용함');
});
