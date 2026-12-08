// The import from this PC (I.2) in the built app: the empty connection list offers what it found,
// the offer opens the preview, and the sessions land under the program's group. A throwaway
// PuTTY session is written to the registry for the run and removed afterwards; the app's data is
// a temporary folder. Other programs' real settings on this PC are only counted, never printed.
//
// A Mac has no registry. There the app reads ~/.ssh/config, which is the person's own: the check
// takes one host of it, never changes it, and says nothing about it when a step fails.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mac } from './lib/local-shell.mjs';
import { launchNativeApp, testBinary } from './lib/native-app.mjs';

const executable = process.env.DACHSTERM_EXE ?? testBinary();

const vendor = 'HKCU\\Software\\SimonTatham';
let name = `DachsTerm check ${randomUUID().slice(0, 8)}`;
let target = ['import-check.invalid', 2222, 'tester'];
// The source the check imports from, and what the app calls it.
const [source, sourceName, offered] = mac
  ? ['openssh', 'OpenSSH', /^OpenSSH config 호스트 \d+개 가져오기…$/]
  : ['putty', 'PuTTY', /^PuTTY 세션 \d+개 가져오기…$/];
const key = `${vendor}\\PuTTY\\Sessions\\${encodeURIComponent(name)}`;
function reg(args) {
  return spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true });
}
const vendorExisted = !mac && reg(['query', vendor]).status === 0;
for (const [value, type, data] of mac
  ? []
  : [
      ['Protocol', 'REG_SZ', 'ssh'],
      ['HostName', 'REG_SZ', 'import-check.invalid'],
      ['UserName', 'REG_SZ', 'tester'],
      ['PortNumber', 'REG_DWORD', '2222'],
    ]) {
  const added = reg(['add', key, '/v', value, '/t', type, '/d', data, '/f']);
  assert.equal(added.status, 0, `reg add ${value}: ${added.stderr}`);
}

/**
 * One host of ~/.ssh/config for the check to import, by what ssh itself makes of it: one that
 * names its user and that no other row of the preview mentions. Null when there is none.
 */
function sshHost(preview) {
  if (preview.includePlan || preview.commandPlan) return null;
  const { profiles } = preview.bundle;
  for (const p of profiles) {
    const others = JSON.stringify(profiles.filter((q) => q !== p)).toLowerCase();
    if (!p.username || p.jumpIds?.length || p.proxy || others.includes(p.name.toLowerCase()))
      continue;
    const resolved = spawnSync('/usr/bin/ssh', ['-G', '--', p.name], { encoding: 'utf8' });
    if (resolved.status !== 0) continue;
    const field = (word) => resolved.stdout.match(new RegExp(`^${word} (.*)$`, 'm'))?.[1];
    return { name: p.name, target: [field('hostname'), Number(field('port')), field('user')] };
  }
  return null;
}

const directory = mkdtempSync(path.join(tmpdir(), 'dachsterm-import-'));
let stop = async () => {};
let nothing = false;
const checks = [];
const pass = (label, detail = '') => {
  checks.push(label);
  console.log(`PASS ${label}${detail ? ` — ${detail}` : ''}`);
};
try {
  const launched = await launchNativeApp({ executable, directory });
  stop = launched.stop;
  const { page } = launched;
  page.setDefaultTimeout(15000);

  const found = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('config_detect'));
  // Only what was found and how many: places and contents stay off the log.
  const summary = found.map((f) => ({
    source: f.source,
    count: f.count,
    skipped: f.skipped,
    include: f.include,
    problem: f.problem,
  }));
  console.log(`found ${JSON.stringify(summary)}`);
  const main = found.find((f) => f.source === source);
  if (mac) {
    assert.ok(
      found.every((f) => f.source === source),
      'a Mac has no registry and no bookmarks program',
    );
    const host = main?.count
      ? sshHost(
          await page.evaluate(
            (source) => window.__TAURI_INTERNALS__.invoke('config_preview_found', { source }),
            source,
          ),
        )
      : null;
    if (!host) {
      console.log('SKIP ~/.ssh/config on this Mac has no host the check can import');
      nothing = true;
      throw new Error('nothing to import');
    }
    ({ name, target } = host);
  }
  assert.ok(main && !main.problem && main.count >= 1, `${sourceName} sessions are found`);
  pass(
    mac ? 'config_detect reads ~/.ssh/config' : 'config_detect reads the PuTTY registry',
    `${main.count} sessions`,
  );

  const offer = page.getByRole('group', { name: '이 PC에서 찾은 세션' });
  await expect(offer).toBeVisible();
  await offer.getByRole('button', { name: offered }).click();
  pass('the empty connection list offers the found sessions');

  const label = page.getByLabel(`${name} 사용자명`);
  await expect(label).toHaveValue(target[2]);
  await page.getByRole('button', { name: '선택 해제' }).click();
  await page.locator('.transfer-row', { hasText: name }).getByRole('checkbox').check();
  await expect(page.getByLabel(new RegExp(`새 ‘${sourceName}’ 그룹 아래에 넣기`))).toBeChecked();
  await page.getByRole('button', { name: '1개 세션 추가' }).click();
  await expect(page.getByText('1개 세션을 추가했습니다.')).toBeVisible();
  pass('the offer opens the preview and adds the ticked session');

  const saved = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('sessions'));
  const added = saved.profiles.find((p) => p.name === name);
  assert.ok(added, 'the session was saved');
  assert.deepEqual([added.host, added.port, added.username], target);
  const group = saved.groups.find((g) => g.id === added.groupId);
  assert.equal(group?.name, sourceName);
  assert.equal(group?.parentId ?? null, null);
  pass(`the session is saved under a new top-level ${sourceName} group`);

  // Found again, the saved session starts unticked.
  await page
    .getByRole('group', { name: '이 PC에서 찾은 설정' })
    .getByRole('button', { name: '다시 찾기' })
    .click();
  const list = page.getByRole('group', { name: '이 PC에서 찾은 설정' });
  await list
    .locator('.found-source', { hasText: sourceName })
    .getByRole('button', { name: '미리보기' })
    .click();
  const row = page.locator('.transfer-row', { hasText: name });
  await expect(row).toContainText('이미 저장된 세션과 같은 대상');
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await page.getByRole('button', { name: '가져오기 취소' }).click();
  pass('a session already saved starts unticked');

  const bookmarks = found.find((f) => f.source === 'bookmarks');
  if (!bookmarks) console.log('SKIP no bookmarks file on this PC');
  else {
    assert.equal(bookmarks.problem, null, 'the bookmarks file this PC uses is readable');
    const entry = list.locator('.found-source', { hasText: '세션 북마크' });
    await expect(entry).toContainText(`세션 북마크 ${bookmarks.count}개`);
    // Entries that were all left out still open, so the preview can say why.
    if (bookmarks.count > 0 || bookmarks.skipped > 0) {
      await entry.getByRole('button', { name: '미리보기' }).click();
      await expect(page.getByRole('heading', { name: /^변환 결과: / })).toContainText(
        `${bookmarks.count}개`,
      );
      await page.getByRole('button', { name: '가져오기 취소' }).click();
    } else await expect(entry.getByRole('button', { name: '미리보기' })).toBeDisabled();
    pass(
      'the bookmarks file this PC uses is found and counted',
      `${bookmarks.count} sessions, ${bookmarks.skipped} left out`,
    );
  }
} catch (error) {
  if (!mac) throw error;
  if (!nothing) {
    // The error may name a host of the person's own.
    console.error(`FAIL after ${checks.at(-1) ?? 'the start'} (details may name a real host)`);
    process.exitCode = 1;
  }
} finally {
  await stop();
  if (!mac) reg(vendorExisted ? ['delete', key, '/f'] : ['delete', vendor, '/f']);
  // WebView2's child processes can hold the profile for a moment after the app exits.
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
if (mac) {
  if (!nothing && !process.exitCode) console.log(`PASS ${checks.length} checks`);
} else {
  assert.notEqual(reg(['query', key]).status, 0, 'the throwaway registry session is removed');
  console.log(`PASS ${checks.length + 1} checks, throwaway registry session removed`);
}
