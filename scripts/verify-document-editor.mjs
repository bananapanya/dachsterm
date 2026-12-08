// TL.4: the tools menu opens a real file of this PC with no terminal open, through the real OS file
// picker (a Mac's picker is stood in for: lib/mac-picker.mjs). Run by `test-local-native.mjs --document-editor-only` (`npm run test:document-editor`)
// after building the app. UI Automation finds the picker and window messages answer it, because
// its classic controls report no patterns on Windows 11 26300. The real pointer and keyboard stay
// with whoever is using this PC.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { documentEnd, mac } from './lib/local-shell.mjs';
import { pickFile } from './lib/mac-picker.mjs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function checkDocumentEditor(page, directory, appPid) {
  const folder = path.join(await realpath(directory), '문서 편집기');
  await mkdir(folder, { recursive: true });
  const name = '한글 문서.txt';
  const file = path.join(folder, name);
  await writeFile(file, '첫 줄\n');
  const tab = page.getByRole('tab', { name, exact: true });
  const dirty = page.getByRole('tab', { name: `${name} 저장 안 됨` });
  const editor = page.locator('.pane-cell:not([hidden]) .file-tab .view-lines').first();
  const open = async (picked) => {
    await page.locator('.toolbar-menu summary', { hasText: '도구' }).click();
    const button = page.getByRole('button', { name: '문서 편집기', exact: true });
    await pickFile(page, () => button.click(), {
      pid: appPid,
      title: '문서 열기',
      command: 'local_file_pick',
      file: picked,
    });
  };
  if (mac) console.log('SKIP the real file picker: on a Mac it would take over the screen');
  const noTerminal = async () => {
    await expect(page.locator('.xterm')).toHaveCount(0);
    await expect(page.getByLabel('작업 상태')).toContainText('연결 없음');
  };

  await open(null);
  await expect(page.locator('.app-error')).toHaveCount(0);
  await expect(page.locator('.file-tab')).toHaveCount(0);
  console.log('PASS closing the file picker opens nothing');

  await open(file);
  await expect(tab).toHaveCSS('font-style', 'normal', { timeout: 15000 });
  await expect(editor).toContainText('첫', { timeout: 30000 });
  await expect(page.locator('.file-tab-banner')).toHaveCount(0);
  await noTerminal();
  console.log('PASS the tools menu opens a Korean-named file with no terminal, and can edit');

  await editor.click();
  await page.keyboard.press(documentEnd);
  await page.keyboard.type('저장');
  await expect(dirty).toBeVisible();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(dirty).toHaveCount(0, { timeout: 15000 });
  assert.equal(await readFile(file, 'utf8'), '첫 줄\n저장');
  await noTerminal();
  console.log('PASS the save key writes the real file under its Korean name');

  await editor.click();
  await page.keyboard.press(documentEnd);
  await page.keyboard.type('버림');
  await expect(dirty).toBeVisible();
  const closeTab = page.getByRole('button', { name: `${name} 탭 닫기` });
  const asked = page.getByRole('dialog', { name: `${name} 저장` });
  await closeTab.click();
  await asked.getByRole('button', { name: '취소', exact: true }).click();
  await expect(asked).toHaveCount(0);
  await expect(dirty).toBeVisible();
  await closeTab.click();
  await asked.getByRole('button', { name: '저장 안 함', exact: true }).click();
  await expect(dirty).toHaveCount(0);
  await expect(tab).toHaveCount(0);
  assert.equal(await readFile(file, 'utf8'), '첫 줄\n저장');
  console.log('PASS closing asks first, cancel keeps the edit, and not saving writes nothing');
}
