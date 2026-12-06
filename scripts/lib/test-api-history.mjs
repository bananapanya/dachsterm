import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from '@playwright/test';

const legacyFile = (data) => path.join(data, 'api', 'history.json');
const legacyRows = [
  {
    path: '',
    method: 'GET',
    url: 'https://test.invalid/legacy?key=private',
    status: 204,
    elapsedMs: 1.25,
    timestamp: 1000,
  },
];
export async function seedLegacyHistory(data) {
  await mkdir(path.join(data, 'api'), { recursive: true });
  await writeFile(legacyFile(data), JSON.stringify(legacyRows));
}
function summaries(data) {
  const db = new DatabaseSync(path.join(data, 'sessions.sqlite3'), { readOnly: true });
  try {
    return db
      .prepare("SELECT id, url, status FROM api_request_history WHERE scope='' ORDER BY id DESC")
      .all();
  } finally {
    db.close();
  }
}
export async function testHistoryMigration(page, data) {
  const legacy = page.locator('.api-history li').filter({ hasText: 'test.invalid/legacy' });
  await expect(legacy).toBeVisible();
  const imported = summaries(data).find((entry) => entry.status === 204);
  assert.ok(imported.id > 0);
  assert.equal(imported.url, 'https://test.invalid/legacy?key=***');
  await assert.rejects(readFile(legacyFile(data)), { code: 'ENOENT' });
  await legacy.getByRole('button', { name: '요청 기록 삭제' }).click();
  await expect(legacy).toHaveCount(0);
  assert.ok(!summaries(data).some((e) => e.id === imported.id));
  // A backup restored after the deletion must not import the entry again.
  await seedLegacyHistory(data);
}
export async function checkHistoryRestart(page, data) {
  const rows = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke('api_history', { root: '' }),
  );
  assert.ok(rows.some((e) => e.url.includes('/first?') && e.status === 200));
  assert.ok(!rows.some((e) => e.url.includes('/legacy')));
  assert.ok(!summaries(data).some((e) => e.url.includes('/legacy')));
  await assert.rejects(readFile(legacyFile(data)), { code: 'ENOENT' });
  console.log(
    'PASS SQLite history migrates, masks query values and survives restart without restoring a deleted item',
  );
}
