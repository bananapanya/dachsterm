import { openNewConnection } from './helpers';
import { expect, test } from '@playwright/test';

test('language changes persist and reach another open window', async ({ page, context }) => {
  await page.goto('/');
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('searchbox', { name: '세션 검색' })).toBeVisible();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('tab', { name: '일반', exact: true }).click();
  await page.getByRole('combobox', { name: '언어', exact: true }).selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(other.getByRole('searchbox', { name: 'Search sessions' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Search sessions' })).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
  await expect(other.locator('html')).toHaveAttribute('lang', 'ko');
});

test('the display scale is kept, and a size the app does not offer is not', async ({ page }) => {
  await page.goto('/');
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click();
    await page.getByRole('tab', { name: '일반', exact: true }).click();
  };
  const scale = page.getByRole('combobox', { name: '화면 배율', exact: true });
  await open();
  await expect(scale).toHaveValue('100');
  await scale.selectOption('125');
  await page.reload();
  await open();
  await expect(scale).toHaveValue('125');
  await page.evaluate(() => localStorage.setItem('dachsterm.uiScale', '900'));
  await page.reload();
  await open();
  await expect(scale).toHaveValue('100');
});

test('open forms and game controls follow the language without losing user input', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await openNewConnection(page);
  const form = page.getByRole('dialog');
  await form.getByLabel('이름', { exact: true }).fill('개발 서버');
  const settings = await context.newPage();
  await settings.goto('/');
  await settings.getByRole('button', { name: '설정', exact: true }).click();
  await settings.getByRole('tab', { name: '일반', exact: true }).click();
  const language = settings.getByRole('combobox', { name: /^(언어|Language)$/ });
  await language.selectOption('en');
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('개발 서버');
  await form.locator('summary', { hasText: 'Advanced options' }).click();
  await expect(form.getByLabel('Terminal encoding')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('details.toolbar-menu summary', { hasText: 'Tools' }).click();
  await page
    .getByRole('navigation', { name: 'Games', exact: true })
    .getByRole('button', { name: 'Snake', exact: true })
    .click();
  await page.getByRole('button', { name: 'Start game', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Snake board' })).toBeVisible();
  await language.selectOption('ko');
  await expect(page.getByRole('group', { name: '스네이크 게임판' })).toBeVisible();
});

test('English board games keep legal moves, difficulty and formation identifiers', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('dachsterm.locale', 'en'));
  await page.goto('/');
  const game = async (name: string) => {
    await page.locator('details.toolbar-menu summary', { hasText: 'Tools' }).click();
    await page
      .getByRole('navigation', { name: 'Games', exact: true })
      .getByRole('button', { name, exact: true })
      .click();
    return page.getByRole('tabpanel', { name, exact: true });
  };
  const chess = await game('Chess');
  await chess.getByLabel('Difficulty').selectOption({ label: 'Hard' });
  await chess.getByLabel('Opponent').selectOption('local');
  await chess.getByRole('button', { name: 'e2 White Pawn', exact: true }).click();
  await chess.getByRole('button', { name: /^e4 .*Legal move$/ }).click();
  await expect(chess.getByRole('status')).toHaveText('Black to move');
  const janggi = await game('Janggi');
  await janggi
    .getByLabel('Cho formation')
    .selectOption({ label: 'Elephant · Horse · Horse · Elephant' });
  await expect(janggi.getByLabel('Cho formation')).toHaveValue('상마마상');
  const othello = await game('Othello');
  await expect(othello.getByRole('status')).toContainText('Black to move');
});

test('the command palette and the shortcut list read and search in English', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dachsterm.locale', 'en'));
  await page.goto('/');
  await expect(page.getByRole('searchbox', { name: 'Search sessions' })).toBeVisible();
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search the command palette' });
  await expect(search).toBeFocused();
  await expect(palette.getByRole('group', { name: 'Tools' })).toBeVisible();
  await expect(palette.getByRole('group', { name: 'Games' })).toBeVisible();
  await search.fill('keyboard shortcuts');
  await expect(palette.getByRole('option').first()).toContainText('Keyboard shortcuts');
  await search.press('Enter');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help.getByText('Move focus between panes', { exact: true })).toBeVisible();
  await expect(help).not.toContainText(/[가-힣]/);
});
