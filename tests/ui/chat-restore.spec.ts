import { expect, test, type Page } from '@playwright/test';
import type { ChatEvent } from '../../src/features/chat/chatState';
import type {} from './fixtures/chat';
import type {} from './fixtures/past-chats';

const emit = (page: Page, events: ChatEvent[]) =>
  page.evaluate((list) => window.__chatEmit(list), events);
const calls = (page: Page) => page.evaluate(() => window.__chat.calls);
const SESSION = '0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a';

test('a chat from before the restart is read again, approval and all, then continued', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/chat.html?reopen');
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  const reopened = (await calls(page)).find((c) => c.command === 'chat_reopen');
  expect(reopened?.args).toEqual({
    id: '6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c',
    connection: 'terminal-1',
  });
  expect((await calls(page)).some((c) => c.command === 'chat_start')).toBe(false);

  // The log from the start: the user's message comes back with the reply and a waiting approval.
  await emit(page, [
    { kind: 'started', session: SESSION, model: 'claude-opus-5-5', cwd: '' },
    { kind: 'userText', text: '배포 스크립트 실행해 줘' },
    { kind: 'text', text: '실행하겠습니다.' },
    {
      kind: 'approvalAsked',
      request: 'r1',
      call: '',
      tool: 'Bash',
      summary: './deploy.sh',
      detail: '',
      edit: null,
      plan: '',
      questions: [],
    },
  ]);
  const conversation = page.getByRole('list', { name: '대화' });
  await expect(conversation).toContainText('배포 스크립트 실행해 줘');
  await expect(conversation).toContainText('./deploy.sh');
  await page.getByRole('button', { name: '이번만 허용' }).click();
  expect((await calls(page)).find((c) => c.command === 'chat_answer')?.args).toMatchObject({
    request: 'r1',
    allow: true,
  });
  await emit(page, [{ kind: 'turnFinished', ok: true, detail: null }]);

  // The agent exited on the server: the same session goes on in a new runner.
  await emit(page, [{ kind: 'ended', reason: 'exited', detail: null }]);
  await page.getByRole('button', { name: '대화 이어서 시작' }).click();
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  // The new runner's folder is then asked for its branch, which is not part of the order.
  const commands = (await calls(page))
    .map((c) => c.command)
    .filter((command) => command !== 'chat_git_refs');
  // The old runner is closed before the new one starts.
  expect(commands.slice(-2)).toEqual(['chat_close', 'chat_start']);
  const started = (await calls(page)).find((c) => c.command === 'chat_start');
  expect(started?.args).toMatchObject({
    id: '6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c',
    start: { resume: SESSION },
  });
  // What was said before stays on screen.
  await expect(conversation).toContainText('배포 스크립트 실행해 줘');
});

test('a full log goes on in a new runner at the end of a turn', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/chat.html?ssh');
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  await emit(page, [
    { kind: 'started', session: SESSION, model: 'claude-opus-5-5', cwd: '' },
    { kind: 'turnFinished', ok: true, detail: null },
    { kind: 'logFull' },
  ]);
  await expect(page.getByRole('list', { name: '대화' })).toContainText('64MiB');
  await expect
    .poll(async () => (await calls(page)).filter((c) => c.command === 'chat_start').length)
    .toBe(2);
  const [, again] = (await calls(page)).filter((c) => c.command === 'chat_start');
  expect(again.args).toMatchObject({ connection: 'terminal-1', start: { resume: SESSION } });
  expect((await calls(page)).map((c) => c.command)).toContain('chat_close');
});

test('the popover lists past chats to open again or forget', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/past-chats.html');
  const popover = page.getByRole('region', { name: '에이전트 채팅', exact: true });
  const past = popover.getByRole('list', { name: '지난 채팅' });
  await expect(past.getByRole('button')).toHaveCount(2);
  await expect(past.getByRole('button', { name: /web01/ })).toContainText('서버에서 실행 중');
  await expect(past.getByRole('button', { name: /이 PC/ })).not.toContainText('서버에서 실행 중');
  await page.screenshot({ path: 'test-results/chat-past.png' });

  // The menu opens over the popover, which stays open while it is used.
  await past.getByRole('button', { name: /이 PC/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '목록에서 제거' }).click();
  await expect(past.getByRole('button')).toHaveCount(1);
  await expect(popover).toBeVisible();

  await past.getByRole('button', { name: /web01/ }).click();
  expect(await page.evaluate(() => window.__pastChats)).toEqual(['forget b', 'go a']);
  await expect(popover).toBeHidden();
});
