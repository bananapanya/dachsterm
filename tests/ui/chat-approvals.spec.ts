import { expect, test, type Page } from '@playwright/test';
import type { ChatEvent } from '../../src/features/chat/chatState';
import type {} from './fixtures/chat-approvals';

const emit = (page: Page, chat: number, events: ChatEvent[]) =>
  page.evaluate(([at, list]) => window.__approvalsEmit(at, list), [chat, events] as const);

const ask = (
  request: string,
  tool: string,
  summary: string,
  more: Partial<Extract<ChatEvent, { kind: 'approvalAsked' }>> = {},
): ChatEvent => ({
  kind: 'approvalAsked',
  request,
  call: '',
  tool,
  summary,
  detail: '',
  edit: null,
  plan: '',
  questions: [],
  ...more,
});

const answers = (page: Page) =>
  page.evaluate(() =>
    window.__approvals.calls
      .filter((c) => c.command === 'chat_answer')
      .map((c) => [c.args.request, c.args.allow]),
  );

test('the chat popover gathers waiting approvals to allow or refuse by chat', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/chat-approvals.html');
  const popover = page.getByRole('region', { name: '에이전트 채팅', exact: true });
  await expect(popover).toBeVisible();
  const waiting = popover.getByRole('region', { name: '승인 대기' });
  await expect(waiting).toHaveCount(0);

  await emit(page, 0, [{ kind: 'started', session: 's1', model: 'm', cwd: '' }]);
  await emit(page, 1, [{ kind: 'started', session: 's2', model: 'm', cwd: '' }]);
  await emit(page, 0, [
    ask('r1', 'Bash', 'npm test'),
    ask('r2', 'Edit', 'src/app.ts', {
      edit: { path: 'src/app.ts', before: 'old line', after: 'new line' },
    }),
  ]);
  await emit(page, 1, [
    ask('r3', 'Write', 'notes.md'),
    ask('r4', 'AskUserQuestion', '', {
      questions: [
        { question: 'Which?', header: '', multi: false, options: [{ label: 'A', detail: '' }] },
      ],
    }),
  ]);
  await expect(waiting).toBeVisible();
  await expect(page.getByRole('button', { name: '에이전트 채팅 · 입력 대기 2' })).toBeVisible();
  const first = waiting.getByRole('region', { name: '채팅 · 이 PC', exact: true });
  const second = waiting.getByRole('region', { name: '채팅 · 이 PC · codex' });
  await page.screenshot({ path: 'test-results/chat-approvals.png' });

  // A command is allowed at once, from the keyboard; the chat's own card is answered with it.
  const command = first.getByRole('group', { name: 'Bash 승인 요청' });
  await expect(command).toContainText('명령을 실행할까요?');
  await expect(command).toContainText('npm test');
  await expect(command.getByRole('button', { name: '이 채팅에서' })).toHaveCount(0);
  await command.getByRole('button', { name: '허용', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(command).toHaveCount(0);
  await expect(page.locator('.chat-pane').getByText('허용함 · Bash npm test')).toBeVisible();
  await expect(popover.locator(':focus')).toHaveCount(1);

  // A file edit is allowed only once its change was opened in the list.
  const edit = first.getByRole('group', { name: 'Edit 승인 요청' });
  const allowEdit = edit.getByRole('button', { name: '허용', exact: true });
  await expect(allowEdit).toBeDisabled();
  await expect(edit.locator('.chat-diff')).toHaveCount(0);
  const show = edit.getByRole('button', { name: '변경 보기' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await show.click();
  await expect(show).toHaveAttribute('aria-expanded', 'true');
  await expect(edit.locator('.chat-diff')).toContainText('+ new line');
  await allowEdit.click();
  await expect(first).toHaveCount(0);

  // An edit whose change was not sent is only refused here; a question is answered in the chat.
  const write = second.getByRole('group', { name: 'Write 승인 요청' });
  await expect(write.getByRole('button', { name: '허용', exact: true })).toBeDisabled();
  await expect(write.getByRole('button', { name: '변경 보기' })).toHaveCount(0);
  await write.getByRole('button', { name: '거부' }).click();
  await expect(write).toHaveCount(0);
  const question = second.getByRole('group', { name: 'AskUserQuestion 승인 요청' });
  await expect(question.getByRole('button', { name: '허용', exact: true })).toHaveCount(0);
  await expect(question.getByRole('button', { name: '거부' })).toHaveCount(0);
  expect(await answers(page)).toEqual([
    ['r1', true],
    ['r2', true],
    ['r3', false],
  ]);
  await question.getByRole('button', { name: '채팅에서 답하기' }).click();
  await expect(popover).toBeHidden();
  expect(await page.evaluate(() => window.__approvals.selected)).toEqual(['b']);
});

test('an approval answered in the chat leaves the list, and a chat window only points there', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/chat-approvals.html');
  const icon = page.getByRole('button', { name: /^에이전트 채팅/ });
  const popover = page.getByRole('region', { name: '에이전트 채팅', exact: true });
  await expect(popover).toBeVisible();
  await emit(page, 0, [
    { kind: 'started', session: 's1', model: 'm', cwd: '' },
    ask('r1', 'Bash', 'ls'),
  ]);
  await expect(popover.getByRole('group', { name: 'Bash 승인 요청' })).toBeVisible();
  await page
    .locator('.chat-pane')
    .getByRole('group', { name: 'Bash 승인 요청' })
    .getByRole('button', { name: '이번만 허용' })
    .click();
  await expect(popover).toBeHidden();
  await icon.click();
  await expect(popover.getByRole('region', { name: '승인 대기' })).toHaveCount(0);

  // A chat in its own window reports what it waits on; it is answered there.
  await page.evaluate(() =>
    window.__appEvent('chat-approvals', {
      window: 'chat-w1',
      report: {
        name: '채팅 · web01',
        approvals: [{ request: 'w1', tool: 'Bash', summary: 'make deploy', question: false }],
      },
    }),
  );
  const away = popover.getByRole('region', { name: '채팅 · web01' });
  await expect(away).toContainText('명령을 실행할까요?');
  await expect(away).toContainText('make deploy');
  await expect(away).toContainText('독립 창에서 답합니다');
  await expect(away.getByRole('button', { name: '허용', exact: true })).toHaveCount(0);
  await expect(icon).toHaveAccessibleName('에이전트 채팅 · 입력 대기 1');
  // Another page cannot pose as a chat window.
  await page.evaluate(() =>
    window.__appEvent('chat-approvals', { window: 'terminal-x', report: null }),
  );
  await expect(away).toBeVisible();
  await page.evaluate(() =>
    window.__appEvent('chat-approvals', { window: 'chat-w1', report: null }),
  );
  await expect(away).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
});
