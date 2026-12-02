import { expect, test, type Page } from '@playwright/test';
import { chatDefaultsKey } from '../../src/features/chat/chatDefaults';
import { chatLaunchKey } from '../../src/features/chat/chatPlaces';
import type {} from './fixtures/connection-enter';

const stored = (page: Page, key: string) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null') as unknown, key);

test('settings choose what a double-click opens and how new chats start', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '설정', exact: true });
  await settings.getByRole('tab', { name: '에이전트', exact: true }).click();
  const chat = settings.getByRole('region', { name: '채팅', exact: true });
  await chat.getByRole('combobox', { name: '세션을 더블클릭하면' }).selectOption('chat');
  await chat.getByRole('combobox', { name: '기본 에이전트' }).selectOption('codex');

  const claude = settings.getByRole('region', { name: 'claude', exact: true });
  await claude.getByRole('combobox', { name: '권한' }).selectOption('plan');
  await claude.getByRole('combobox', { name: '모델' }).selectOption('sonnet');
  await claude.getByRole('combobox', { name: '추론 강도' }).selectOption('high');
  const codex = settings.getByRole('region', { name: 'codex', exact: true });
  // Codex names its models only in a chat; none has run in this browser.
  await expect(codex).toContainText('codex 채팅을 한 번 열면');
  await expect(codex.getByRole('combobox', { name: '권한' })).not.toContainText('편집 자동 승인');
  await codex.getByRole('combobox', { name: '권한' }).selectOption('bypassPermissions');
  await expect(codex.getByRole('note')).toContainText('묻지 않고 파일을 바꾸고');
  await settings.screenshot({ path: 'test-results/chat-settings.png' });

  expect(await stored(page, chatDefaultsKey)).toEqual({
    openAs: 'chat',
    start: {
      claude: { mode: 'plan', model: 'sonnet', effort: 'high' },
      codex: { mode: 'bypassPermissions', model: '', effort: '' },
    },
  });
  expect(await stored(page, chatLaunchKey)).toMatchObject({ program: 'codex' });
  // The title bar's chat entry shows the same agent at once.
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+Shift+KeyA');
  const popover = page.getByRole('region', { name: '에이전트 채팅', exact: true });
  await expect(popover.getByRole('radio', { name: 'codex' })).toBeChecked();
});

test('a session opens as a chat by its own choice or by the setting', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/connection-enter.html');
  const chats = () => page.evaluate(() => window.__connectionEnter.chats);
  await page.getByRole('button', { name: /채팅 세션/ }).dblclick();
  expect(await chats()).toEqual(['chatty']);
  // Its menu puts Enter on the chat, the other session's on connecting.
  await page.getByRole('button', { name: /채팅 세션/ }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /채팅으로 열기/ })).toContainText('Enter');
  await expect(page.getByRole('menuitem', { name: /연결/ }).first()).not.toContainText('Enter');
  await page.keyboard.press('Escape');

  await page.evaluate(
    (key) => localStorage.setItem(key, JSON.stringify({ openAs: 'chat' })),
    chatDefaultsKey,
  );
  await page.reload();
  await page.getByRole('button', { name: /키 세션/ }).dblclick();
  expect(await chats()).toEqual(['enter']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the start screen starts in the default mode, which it can change', async ({ page }) => {
  await page.addInitScript(
    (key) =>
      localStorage.setItem(
        key,
        JSON.stringify({ start: { claude: { mode: 'plan' }, codex: { mode: 'readOnly' } } }),
      ),
    chatDefaultsKey,
  );
  await page.goto('/tests/ui/fixtures/chat-start.html');
  const dialog = page.getByRole('dialog', { name: '채팅으로 열기' });
  const mode = dialog.getByRole('combobox', { name: '권한' });
  await expect(mode).toHaveValue('plan');
  await dialog.getByRole('combobox', { name: '에이전트' }).selectOption('codex');
  await expect(mode).toHaveValue('readOnly');
  await mode.selectOption('bypassPermissions');
  await expect(dialog).toContainText('권한 확인을 건너뛰어');
  await dialog.getByRole('combobox', { name: '폴더' }).fill('/srv/app');
  await dialog.getByRole('button', { name: '열기' }).click();
  expect(await page.evaluate(() => window.__chatStart)).toEqual({
    folder: '/srv/app',
    program: 'codex',
    mode: 'bypassPermissions',
  });
});
