import { expect, test } from '@playwright/test';
import type {} from './fixtures/chat-window';

test('a chat moved to a window of its own reads on where its tab stopped', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/chat-window.html');
  const conversation = page.getByRole('list', { name: '대화' });
  // What the tab showed comes along, and reading goes on through the same connection.
  await expect(conversation).toContainText('로그를 정리해 줘');
  await expect(page.locator('.toolbar')).toContainText('web01');
  const calls = () => page.evaluate(() => window.__chatWindow);
  await expect.poll(async () => (await calls()).map((c) => c.command)).toContain('chat_attach');
  expect((await calls()).find((c) => c.command === 'chat_attach')?.args).toEqual({
    id: '6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c',
    connection: 'c1',
  });
  // A window of its own has no tabs to open another chat in.
  await expect(page.getByRole('button', { name: '같은 위치에서 새 채팅' })).toHaveCount(0);
  // The main window's agent list hears what this window's chat is doing, under this window's label.
  const told = () =>
    page.evaluate(() =>
      window.__chatWindowTold
        .filter((t) => t.event === 'agent-status')
        .map((t) => t.payload as { window: string; report: { state: string } | null }),
    );
  await expect
    .poll(async () => (await told()).at(-1))
    .toMatchObject({
      window: 'chat-6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c',
      report: { state: 'working' },
    });

  await page.evaluate(() =>
    window.__chatWindowEmit([
      { kind: 'text', text: '정리했습니다.' },
      { kind: 'turnFinished', ok: true, detail: null },
    ]),
  );
  await expect(conversation).toContainText('정리했습니다.');
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  // A finished turn leaves nothing to report, so the row goes.
  await expect.poll(async () => (await told()).at(-1)?.report).toBeNull();
  await page.screenshot({ path: 'test-results/chat-window.png' });
});

test('a hand-over the window cannot read is said, not guessed at', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/chat-window.html?broken');
  await expect(page.getByRole('alert')).toContainText('옮겨 온 채팅 정보를 읽을 수 없습니다.');
  expect(await page.evaluate(() => window.__chatWindow.map((c) => c.command))).toEqual([
    'chat_detached_info',
  ]);
});
