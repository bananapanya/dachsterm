import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';

export async function testRequestFolders(page, directory) {
  const root = page.getByRole('treeitem', { name: '개인 요청', exact: true });
  await root.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '새 폴더', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('textbox').fill('상태 점검');
  await form.getByRole('button', { name: '만들기', exact: true }).click();
  const folder = page.getByRole('treeitem', { name: '상태 점검', exact: true });
  const history = page.locator('.api-history li').filter({ hasText: '127.0.0.1' }).first();
  const historyButton = history.getByRole('button').first();
  await expect(historyButton).toContainText('200');
  await historyButton.dragTo(folder);
  const saved = page.getByRole('treeitem', { name: /GET 요청/ });
  await expect(saved).toBeVisible();
  await expect(saved).toBeFocused();
  await page.keyboard.press('F2');
  await form.getByRole('textbox').fill('서비스 상태');
  await form.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: /서비스 상태/ })).toBeVisible();
  const file = (name) => path.join(directory, '상태 점검', name + '.req.json');
  const archived = JSON.parse(await readFile(file('서비스 상태'), 'utf8'));
  assert.equal(archived.method, 'GET');
  assert.match(archived.url, /^http:\/\/127\.0\.0\.1:/);
  assert.equal(archived.name, '서비스 상태');
  await history.getByRole('button', { name: '폴더에 저장' }).focus();
  await page.keyboard.press('Enter');
  await form.getByRole('combobox', { name: '저장할 폴더' }).selectOption('상태 점검');
  await form.getByRole('textbox').fill('키보드 보관');
  await form.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: /키보드 보관/ })).toBeVisible();
  assert.equal(JSON.parse(await readFile(file('키보드 보관'), 'utf8')).url, archived.url);
  await page.getByRole('button', { name: '새 API 요청', exact: true }).click();
  await page.getByRole('combobox', { name: '메서드', exact: true }).selectOption('PATCH');
  await page.getByTestId('api-url').getByRole('textbox').focus();
  await page.keyboard.insertText('http://127.0.0.1/editor');
  await page.getByRole('tab', { name: /PATCH 새 API 요청/ }).dragTo(folder);
  const editorFile = page.getByRole('treeitem', { name: /PATCH.*새 API 요청/ });
  await expect(editorFile).toBeVisible();
  const editor = JSON.parse(await readFile(file('새 API 요청'), 'utf8'));
  assert.equal(editor.method, 'PATCH');
  assert.equal(editor.url, 'http://127.0.0.1/editor');
  await page.getByRole('button', { name: /PATCH 새 API 요청.*닫기/ }).click();
  await expect(form).toHaveCount(0);
  console.log(
    'PASS real request history to folder, rename on disk, keyboard save and active tab drop',
  );
}
