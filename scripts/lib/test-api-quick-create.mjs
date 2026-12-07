import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';

export async function testQuickCreate(page) {
  const invoke = (name, args) =>
    page.evaluate(
      ([command, input]) => window.__TAURI_INTERNALS__.invoke(command, input),
      [name, args],
    );
  await page
    .getByRole('tablist', { name: 'API 목록 보기' })
    .getByRole('tab', { name: '컬렉션' })
    .click();
  await page.getByRole('button', { name: '컬렉션 추가' }).click();
  await page.getByRole('menuitem', { name: '새 컬렉션 만들기', exact: true }).click();
  const input = page.getByRole('textbox', { name: '이름 바꾸기' });
  await expect(input).toHaveValue('새 컬렉션');
  const root = (await invoke('api_collection_list')).find(
    (entry) => path.basename(entry) === '새 컬렉션',
  );
  assert.ok(root);
  const manifest = async () =>
    JSON.parse(await readFile(path.join(root, 'collection.json'), 'utf8'));
  const before = await manifest();
  await input.fill('빠른 생성');
  await input.press('Enter');
  const owner = page.getByRole('treeitem', { name: '빠른 생성', exact: true });
  await expect(owner).toBeFocused();
  assert.deepEqual(await manifest(), { ...before, name: '빠른 생성' });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  async function select(label) {
    await owner.click({ button: 'right' });
    await page.getByRole('menuitem', { name: label, exact: true }).click();
  }
  await select('새 폴더');
  await expect(input).toHaveValue('새 폴더');
  await input.fill('취소');
  await input.press('Escape');
  await expect(page.getByRole('treeitem', { name: '새 폴더', exact: true })).toBeFocused();
  const action = { kind: 'create', itemKind: 'folder', parent: '', name: '새 폴더' };
  const names = await Promise.all(
    [1, 2].map(() => invoke('api_tree_apply', { root, action, uniqueName: true })),
  );
  assert.deepEqual(new Set(names), new Set(['새 폴더 (2)', '새 폴더 (3)']));
  await assert.rejects(invoke('api_tree_apply', { root, action }));
  // A collection created by an earlier version can still contain private load scenarios.
  const legacyPath = path.join(root, 'loads', 'archived.load.json');
  const legacy = '{"format":1,"name":"archived"}';
  await mkdir(path.dirname(legacyPath), { recursive: true });
  await writeFile(legacyPath, legacy);
  await page
    .getByRole('tabpanel', { name: '컬렉션', exact: true })
    .getByRole('button', { name: '새로고침', exact: true })
    .click();
  await expect(page.getByRole('treeitem', { name: 'archived', exact: true })).toHaveCount(0);
  await owner.click({ button: 'right' });
  await expect(
    page.getByRole('menuitem', { name: '이 폴더로 Mock 만들기', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: '새 Mock 성능 시나리오', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  const name = '새 Mock';
  const folder = 'mocks';
  const suffix = '.mock.json';
  for (const candidate of [name, name + ' (2)']) {
    await select('이 폴더로 Mock 만들기');
    await expect(page.getByRole('tab', { name: 'Mock ' + candidate, exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    assert.equal(
      JSON.parse(await readFile(path.join(root, folder, candidate + suffix), 'utf8')).format,
      1,
    );
  }
  const source = await readFile(path.join(root, folder, name + suffix), 'utf8');
  await page.getByRole('treeitem', { name, exact: true }).press('Shift+F10');
  await page.getByRole('menuitem', { name: '다른 이름으로 저장…' }).click();
  const dialog = page.getByRole('dialog', { name: '다른 이름으로 저장' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  const copy = 'Mock 검사 사본';
  await dialog.getByRole('textbox').fill(copy);
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Mock ' + copy, exact: true })).toBeVisible();
  assert.equal(await readFile(path.join(root, folder, name + suffix), 'utf8'), source);
  assert.equal(
    JSON.parse(await readFile(path.join(root, folder, copy + suffix), 'utf8')).format,
    1,
  );
  assert.equal(await readFile(legacyPath, 'utf8'), legacy);
  console.log('PASS managed collections, folders and Mock copies preserve retired scenario files');
}
