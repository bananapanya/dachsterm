import { expect, test } from '@playwright/test';

// AC.14: a folder is chosen for a new chat, kept as a favorite, and opened from there in one click.

test('a favorite folder is found, added and opened as a chat', async ({ page }) => {
  await page.goto('/');
  const section = page.getByRole('region', { name: '즐겨찾기', exact: true });
  // With nothing kept yet the list still says where folders go.
  await section.getByRole('button', { name: '작업 폴더 추가…' }).click();
  const dialog = page.getByRole('dialog', { name: '작업 폴더 즐겨찾기' });
  await expect(dialog.getByRole('combobox', { name: '위치' })).toContainText('이 PC');
  await dialog.getByRole('combobox', { name: '폴더' }).fill('/Users/me/work/app');
  await dialog.getByRole('combobox', { name: '클릭하면' }).selectOption('chat:codex');
  await page.screenshot({ path: 'test-results/favorite-add.png' });
  await dialog.getByRole('button', { name: '추가', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const row = section.getByRole('list', { name: '즐겨찾기' }).getByRole('button').first();
  await expect(row).toContainText('app');
  await row.click();
  const tabs = page.getByRole('tab', { name: /채팅 · 이 PC/ });
  await expect(tabs).toHaveCount(1);
  // The chat menu lists it too, and goes to the chat that is open there.
  await page.keyboard.press('ControlOrMeta+Shift+KeyA');
  const popover = page.getByRole('region', { name: '에이전트 채팅', exact: true });
  await page.screenshot({ path: 'test-results/favorite-launcher.png' });
  await popover.getByRole('list', { name: '즐겨찾기 폴더' }).getByRole('button').click();
  await expect(tabs).toHaveCount(1);

  // Its menu renames it.
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '수정…' }).click();
  const edit = page.getByRole('dialog', { name: '작업 폴더 즐겨찾기 수정' });
  await expect(edit.getByRole('combobox', { name: '클릭하면' })).toHaveValue('chat:codex');
  await edit.getByRole('textbox', { name: '즐겨찾기 이름' }).fill('내 앱');
  await edit.getByRole('button', { name: '저장', exact: true }).click();
  await expect(row).toContainText('내 앱');
  await page.reload();
  await expect(row).toContainText('내 앱');
});

test('a new chat asks for its folder and can keep it', async ({ page }) => {
  await page.goto('/');
  // The shortcut does nothing until the app has drawn itself.
  await expect(page.getByRole('region', { name: '즐겨찾기', exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+KeyA');
  await page.getByRole('button', { name: '작업 폴더 골라 열기…' }).click();
  const dialog = page.getByRole('dialog', { name: '작업 폴더 골라 새 채팅' });
  await dialog.getByRole('combobox', { name: '폴더' }).fill('/Users/me/notes');
  await dialog.getByRole('checkbox', { name: /즐겨찾기에 추가/ }).check();
  await page.screenshot({ path: 'test-results/chat-choose-folder.png' });
  await dialog.getByRole('button', { name: '열기', exact: true }).click();
  await expect(page.getByRole('tab', { name: /채팅 · 이 PC/ })).toBeVisible();
  const favorites = page.getByRole('region', { name: '즐겨찾기', exact: true });
  await expect(favorites.getByRole('list', { name: '즐겨찾기' })).toContainText('/Users/me/notes');
});
