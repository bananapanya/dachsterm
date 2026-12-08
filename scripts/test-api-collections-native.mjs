// Exercise the API sidebar against the packaged webview and files in disposable collections.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect } from '@playwright/test';
import { launchNativeApp } from './lib/native-app.mjs';
import {
  seedLegacyHistory,
  testHistoryMigration,
  checkHistoryRestart,
  testMeasureFromHistoryAndCollection,
} from './lib/test-api-history.mjs';
import { testApiRunner } from './lib/test-api-runner.mjs';
import { testApiVariables } from './lib/test-api-variables.mjs';
import { testApiSoap } from './lib/test-api-soap.mjs';
import { testMockTraffic } from './lib/test-api-mock-traffic.mjs';
import { testMockServices } from './lib/test-api-mock-services.mjs';
import { testMockContracts } from './lib/test-api-mock-contracts.mjs';
import {
  testApiRequest,
  testFirstRequest,
  testSaveFirstCollection,
} from './lib/test-api-request.mjs';
import { testApiServerPerformance } from './lib/test-api-server-performance.mjs';
import { testApiTcp } from './lib/test-api-tcp.mjs';
import { testQuickCreate } from './lib/test-api-quick-create.mjs';
import { testApiExchange } from './lib/test-api-exchange.mjs';
import { mac } from './lib/local-shell.mjs';
import { pickFile } from './lib/mac-picker.mjs';
import { foldSidebar, showSidebarView } from './native-workspace.mjs';

if (mac) console.log('SKIP the OS file pickers: on a Mac they would take over the screen');
const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-api-'));
const data = path.join(directory, 'app');
const orders = path.join(directory, '주문 모음');
const archive = path.join(directory, '보관 모음');
const moved = path.join(directory, '옮긴 주문');
const json = async (file) => JSON.parse(await readFile(file, 'utf8'));
let app;
let page;
async function launch() {
  app = await launchNativeApp({ directory: data });
  page = app.page;
}
const invoke = (name, args) =>
  page.evaluate(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a), [name, args]);
const item = (text) => page.getByRole('treeitem').filter({ hasText: text });
async function pickFolder(action, folder) {
  await page.getByRole('button', { name: '컬렉션 추가' }).click();
  const item = page.getByRole('menuitem', { name: action, exact: true });
  await pickFile(page, () => item.click(), {
    pid: app.app.pid,
    title: 'API 컬렉션 폴더 선택',
    command: 'api_collection_pick',
    file: folder,
  });
}
const menu = async (text, action) => {
  await item(text).click({ button: 'right' });
  const label = action === '이름 바꾸기' ? /^이름 바꾸기(?:\s*F2)?$/ : action;
  await page.getByRole('menuitem', { name: label, exact: true }).click();
};
const create = async (parent, action, name) => {
  await menu(parent, action);
  if (action === '새 요청') await item('새 요청').press('F2');
  const edit = page.getByRole('textbox', { name: '이름 바꾸기' });
  await edit.fill(name);
  await edit.press('Enter');
  await expect(edit).toBeHidden();
};
try {
  await mkdir(data);
  await seedLegacyHistory(data);
  await launch();
  await showSidebarView(page, 'API');
  await testFirstRequest(page);
  await showSidebarView(page, 'API');
  await testHistoryMigration(page, data);
  await testApiServerPerformance(page);
  await showSidebarView(page, 'API');
  await testSaveFirstCollection(page, data);
  await page.getByRole('button', { name: '컬렉션 추가' }).click();
  await page.getByRole('menuitem', { name: '지정한 폴더에 컬렉션 만들기…' }).click();
  const nameDialog = page.getByRole('dialog', { name: '새 컬렉션 만들기' });
  await expect(nameDialog.getByRole('textbox')).toBeFocused();
  await expect(nameDialog.getByRole('textbox')).toHaveValue('');
  await nameDialog.getByRole('textbox').fill('주문 모음');
  const place = nameDialog.getByRole('button', { name: '위치 변경…' });
  await pickFile(page, () => place.click(), {
    pid: app.app.pid,
    title: '새 컬렉션을 만들 상위 폴더 선택',
    command: 'api_collection_pick',
    file: directory,
  });
  await expect(nameDialog.locator('output')).toContainText(path.basename(directory));
  await nameDialog.getByRole('button', { name: '만들기', exact: true }).click();
  await expect(item('주문 모음')).toBeVisible();
  const [root] = await invoke('api_collection_list');
  await invoke('api_collection_new', { name: '보관 모음', parent: directory });
  assert.equal(await invoke('api_collection_open', { root: orders }), root);
  assert.equal((await invoke('api_collection_list')).length, 2);
  const manifest = await json(path.join(orders, 'collection.json'));
  assert.equal(manifest.format, 1);
  assert.match(manifest.id, /^[\da-f-]{36}$/i);
  await page
    .getByRole('tabpanel', { name: 'API' })
    .getByRole('button', { name: '새로고침' })
    .click();
  await create('주문 모음', '새 폴더', '접수');
  await create('주문 모음', '새 요청', '건수');
  await expect(item('건수')).toContainText('GET');
  const file = '건수.req.json';
  const request = await json(path.join(orders, file));
  assert.equal(request.name, '건수');
  console.log('PASS create two collections and add a folder and a request through the sidebar');

  await item('건수').dragTo(item('접수'), { targetPosition: { x: 30, y: 2 } });
  const folderSeq = (await json(path.join(orders, '접수', 'folder.json'))).seq;
  await expect.poll(async () => (await json(path.join(orders, file))).seq).toBeLessThan(folderSeq);
  await expect(page.getByRole('treeitem').nth(1)).toContainText('건수');
  await item('건수').dragTo(item('접수'));
  await expect(item('건수')).toHaveAttribute('aria-level', '3');
  assert.equal((await json(path.join(orders, '접수', file))).name, '건수');
  await item('건수').dragTo(item('주문 모음'));
  await expect(item('건수')).toHaveAttribute('aria-level', '2');
  await item('접수').click();
  console.log(
    'PASS dropping above a sibling changes seq and dropping into a folder moves the file',
  );

  // Use a real pointer gesture across collections. The source must still exist afterwards.
  await item('건수').dragTo(item('보관 모음'));
  await expect
    .poll(async () => (await json(path.join(archive, file)).catch(() => null))?.name)
    .toBe('건수');
  assert.equal((await json(path.join(orders, file))).name, '건수');
  console.log('PASS dragging a request to another collection copies its file');

  // Narrow the sources to the copied request by collapsing the first collection.
  await item('주문 모음').click();
  await menu('건수', '복제');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('복제본');
  await dialog.getByRole('button', { name: '복제', exact: true }).click();
  await menu('복제본', '이름 바꾸기');
  const inlineName = page.getByRole('textbox', { name: '이름 바꾸기' });
  await inlineName.fill('집계 사본');
  await inlineName.press('Enter');
  await expect(item('집계 사본')).toBeVisible();
  assert.equal((await json(path.join(archive, '집계 사본.req.json'))).name, '집계 사본');
  await menu('집계 사본', '삭제');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(item('집계 사본')).toBeVisible();
  await menu('집계 사본', '삭제');
  await dialog.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(item('집계 사본')).toHaveCount(0);
  await assert.rejects(readFile(path.join(archive, '집계 사본.req.json')), { code: 'ENOENT' });
  console.log('PASS duplicate, rename and confirmed deletion are reflected on disk');
  // Opening a collection reads its files again. Wait for that read to end before moving one of
  // them: a file that goes away in the middle of it fails the whole read.
  await page.evaluate(() => {
    window.__apiReread = false;
    window.addEventListener('dachsterm-api-reread', () => (window.__apiReread = true), {
      once: true,
    });
  });
  await item('주문 모음').click();
  await expect.poll(() => page.evaluate(() => window.__apiReread)).toBe(true);

  const nested = path.join(orders, '접수', file);
  await rename(path.join(orders, file), nested);
  await writeFile(nested, JSON.stringify({ ...request, name: '집계', method: 'POST' }));
  await item('접수').click();
  await expect(item('집계')).toContainText('POST');
  await foldSidebar(page);
  await writeFile(nested, JSON.stringify({ ...request, name: '집계', method: 'PATCH' }));
  await showSidebarView(page, 'API');
  await item('접수').click();
  await expect(item('집계')).toContainText('PATCH');
  await writeFile(nested, '{bad external edit');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const broken = page.getByRole('treeitem').filter({ has: page.getByLabel('읽기 오류') });
  await expect(broken).toBeVisible();
  await broken.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '원문 보기' }).click();
  await expect(page.getByRole('dialog')).toContainText('{bad external edit');
  await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).last().click();
  await writeFile(nested, JSON.stringify({ ...request, name: '집계', method: 'PUT' }));
  console.log(
    'PASS folder expansion and window focus reread external edits, including damaged JSON',
  );

  await app.stop();
  app = undefined;
  await launch();
  await showSidebarView(page, 'API');
  await expect(item('주문 모음')).toBeVisible();
  await checkHistoryRestart(page, data);
  await item('접수').click();
  await expect(item('집계')).toContainText('PUT');
  await menu('주문 모음', '목록에서 닫기');
  await expect(item('주문 모음')).toHaveCount(0);
  await rename(orders, moved);
  await pickFolder('기존 컬렉션 폴더 열기', moved);
  await expect(item('주문 모음')).toBeVisible();
  const [, newRoot] = await invoke('api_collection_list');
  const tree = await invoke('api_tree', { root: newRoot });
  assert.equal(tree.id, manifest.id);
  assert.equal(tree.items[0].children[0].name, '집계');
  await assert.rejects(invoke('api_tree', { root }));
  console.log(
    'PASS restart restores the tree and a moved collection reopens with its original UUID',
  );
  await testApiTcp(page, newRoot);
  await testApiRequest(page, newRoot, path.join('접수', file), path.join(data, 'api', manifest.id));
  await testApiExchange(page);
  await testApiVariables(page, newRoot);
  await testApiRunner(page, app.app.pid, directory);
  await testApiSoap(page);
  await testMockTraffic(page, newRoot);
  await showSidebarView(page, 'API');
  await testMeasureFromHistoryAndCollection(page);
  await testQuickCreate(page);
  await testMockServices(page, async () => {
    await app.stop();
    await launch();
    return page;
  });
  await testMockContracts(page);
} finally {
  try {
    await app?.stop();
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
