import { expect, test, type Page } from '@playwright/test';
import type { ChatEvent } from '../../src/features/chat/chatState';
import { chatPrefsKey } from '../../src/features/chat/chatPrefs';
import type {} from './fixtures/chat';

// AC.14: how a chat looks and answers, its own commands, and messages sent during a turn.

const emit = (page: Page, events: ChatEvent[]) =>
  page.evaluate((list) => window.__chatEmit(list), events);
const calls = (page: Page, command: string) =>
  page.evaluate(
    (name) => window.__chat.calls.filter((c) => c.command === name).map((c) => c.args),
    command,
  );
const prompt = (page: Page) => page.getByRole('textbox', { name: '프롬프트' });
const tool = (id: string, summary: string): ChatEvent[] =>
  [
    { kind: 'toolStarted', id, name: 'Bash', summary, edit: null, body: summary },
    { kind: 'toolFinished', id, ok: true, output: `${summary} 결과` },
  ] as ChatEvent[];

async function open(page: Page) {
  await page.goto('/tests/ui/fixtures/chat.html');
  await expect(prompt(page)).toBeEnabled();
  await emit(page, [
    { kind: 'started', session: 's', model: 'claude-opus-5-5', cwd: '/Users/me/work/app' },
    {
      kind: 'capabilities',
      models: [],
      commands: [],
      agents: [],
      permissionMode: 'default',
      account: { plan: 'Claude Max', email: '' },
      outputStyle: 'default',
      styles: ['default', 'Concise', 'Explanatory'],
    },
  ]);
}
const settings = async (page: Page) => {
  await page.getByRole('button', { name: '대화 설정' }).click();
  return page.getByRole('dialog', { name: '대화 설정' });
};
const setting = async (page: Page, group: string, choice: string) => {
  const panel = await settings(page);
  await panel
    .getByRole('group', { name: group })
    .getByRole('button', { name: choice, exact: true })
    .click();
  await page.keyboard.press('Escape');
};

test('the conversation fills the pane, and narrows when asked to', async ({ page }) => {
  await open(page);
  await prompt(page).fill('hi');
  await prompt(page).press('Enter');
  await emit(page, [{ kind: 'text', text: '가나다 '.repeat(200) }]);
  const pane = page.locator('.chat-pane');
  const column = page.locator('.chat-column');
  const width = async (of: typeof pane) => (await of.boundingBox())!.width;
  // Only the padding is left at the sides.
  expect((await width(pane)) - (await width(column))).toBeLessThan(60);
  await setting(page, '대화 폭', '좁게');
  await expect.poll(() => width(column)).toBeLessThanOrEqual(820);
  const saved = await page.evaluate((key) => localStorage.getItem(key), chatPrefsKey);
  expect(JSON.parse(saved ?? '{}')).toMatchObject({ width: 'narrow' });
});

test('the view folds the steps into a line, or unfolds what each did', async ({ page }) => {
  await open(page);
  await prompt(page).fill('hi');
  await prompt(page).press('Enter');
  await emit(page, [
    { kind: 'text', text: '살펴봅니다' },
    ...tool('a', 'ls src'),
    ...tool('b', 'cat main.ts'),
    { kind: 'text', text: '끝났습니다' },
  ]);
  await expect(page.getByText('ls src', { exact: true })).toBeVisible();
  await setting(page, '보기 방식', '요약');
  const steps = page.getByRole('button', { name: /작업 2개/ });
  await expect(steps).toBeVisible();
  await expect(page.getByText('ls src', { exact: true })).toHaveCount(0);
  await steps.click();
  await expect(page.getByText('ls src', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/chat-compact.png' });
  await setting(page, '보기 방식', '자세히');
  await expect(page.getByText('cat main.ts 결과')).toBeVisible();
});

test('the output style is asked of the agent and shown once it holds', async ({ page }) => {
  await open(page);
  const panel = await settings(page);
  const styles = panel.getByRole('group', { name: '응답 스타일' });
  await expect(styles.getByRole('button', { name: '기본', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.screenshot({ path: 'test-results/chat-view-settings.png' });
  await styles.getByRole('button', { name: 'Explanatory' }).click();
  await expect.poll(() => calls(page, 'chat_set_output_style')).toHaveLength(1);
  expect((await calls(page, 'chat_set_output_style'))[0]).toMatchObject({ style: 'Explanatory' });
  await emit(page, [{ kind: 'outputStyle', style: 'Explanatory' }]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '대화 설정' })).toContainText('Explanatory');
});

test("the chat's own commands act at once and leave the prompt empty", async ({ page }) => {
  await open(page);
  await prompt(page).fill('/');
  await expect(page.getByRole('listbox', { name: '명령' })).toBeVisible();
  await page.screenshot({ path: 'test-results/chat-commands.png' });
  await prompt(page).fill('/view');
  await prompt(page).press('Enter');
  await expect(page.getByRole('dialog', { name: '대화 설정' })).toBeVisible();
  await expect(prompt(page)).toHaveValue('');
  await page.keyboard.press('Escape');
  await prompt(page).fill('/clear');
  await prompt(page).press('Enter');
  expect(await calls(page, 'anew')).toHaveLength(1);
  // None of them was a message.
  expect(await calls(page, 'chat_send')).toHaveLength(0);
});

test('a message during a turn waits, is changed, and goes when the turn ends', async ({ page }) => {
  await open(page);
  const box = prompt(page);
  await box.fill('first');
  await box.press('Enter');
  await expect(page.getByRole('button', { name: '작업 중지' })).toBeVisible();
  // Enter joins the turn, and with Ctrl or Command it waits for the end.
  await box.fill('join');
  await box.press('Enter');
  await expect.poll(() => calls(page, 'chat_send')).toHaveLength(2);
  await box.fill('second');
  await box.press('ControlOrMeta+Enter');
  await box.fill('third');
  await page.getByRole('button', { name: '보내는 방식: 바로 반영' }).click();
  await page.screenshot({ path: 'test-results/chat-send-ways.png' });
  await page
    .getByRole('dialog', { name: '이 메시지 보내기' })
    .getByRole('button', { name: /^끝나면 보내기/ })
    .click();
  const waiting = page.getByRole('region', { name: '대기 중인 메시지' });
  await expect(waiting.getByRole('listitem')).toHaveCount(2);
  await page.screenshot({ path: 'test-results/chat-queue.png' });
  expect(await calls(page, 'chat_send')).toHaveLength(2);

  // Back in the prompt box, and in line again after the change.
  await waiting
    .getByRole('listitem')
    .filter({ hasText: 'second' })
    .getByRole('button', { name: '입력창으로 옮겨 고치기' })
    .click();
  await expect(box).toHaveValue('second');
  await box.fill('second, changed');
  await box.press('ControlOrMeta+Enter');
  await expect(waiting.getByRole('listitem')).toHaveCount(2);

  await emit(page, [{ kind: 'turnFinished', ok: true, detail: null }]);
  await expect.poll(() => calls(page, 'chat_send')).toHaveLength(3);
  expect((await calls(page, 'chat_send'))[2]).toMatchObject({ text: 'third' });
  await expect(waiting.getByRole('listitem')).toHaveCount(1);

  // A turn that failed holds the rest until the user says so.
  await emit(page, [{ kind: 'turnFinished', ok: false, detail: null }]);
  await expect(waiting).toContainText('작업이 멈춰서');
  await waiting.getByRole('button', { name: '이어서 보내기' }).click();
  await expect.poll(() => calls(page, 'chat_send')).toHaveLength(4);
  expect((await calls(page, 'chat_send'))[3]).toMatchObject({ text: 'second, changed' });
  await expect(waiting).toHaveCount(0);
});

test('Enter can be kept for new lines', async ({ page }) => {
  await open(page);
  const panel = await settings(page);
  // How a message is sent during a turn is chosen for each message, not here.
  await expect(panel.getByRole('button', { name: '끝나면 보내기' })).toHaveCount(0);
  await panel.getByRole('group', { name: '보내기 키' }).getByRole('button').nth(1).click();
  await page.keyboard.press('Escape');
  await prompt(page).fill('one');
  await prompt(page).press('Enter');
  await prompt(page).pressSequentially('two');
  await expect(prompt(page)).toHaveValue('one\ntwo');
  await prompt(page).press('ControlOrMeta+Enter');
  await expect.poll(() => calls(page, 'chat_send')).toHaveLength(1);
});
