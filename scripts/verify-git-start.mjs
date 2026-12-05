// GV.7 on this PC: in a folder that is not a repository, the Git view makes one with `git init`,
// and clones one into a new folder from the tab's terminal, after which the file view goes there.
// The clone's source is a bare repository in the scratch folder; nothing is fetched from outside.
// Run by `test-local-native.mjs --git-start-only` (`npm run test:git-start`).
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { showSidebarView } from './native-workspace.mjs';

function git(cwd, ...args) {
  const done = spawnSync(
    'git',
    ['-c', 'user.name=p', '-c', 'user.email=p@example.invalid', ...args],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(done.status, 0, done.stderr);
  return done.stdout;
}

export async function checkGitStart(page, command, pane, directory) {
  const root = path.join(await realpath(directory), 'gv7 start');
  const made = path.join(root, 'made');
  const into = path.join(root, 'into');
  const source = path.join(root, 'source');
  for (const folder of [made, into, source]) await mkdir(folder, { recursive: true });
  git(source, 'init', '-q', '-b', 'gv7');
  await writeFile(path.join(source, 'from-bare.txt'), 'x\n');
  git(source, 'add', '.');
  git(source, 'commit', '-q', '--no-gpg-sign', '-m', 'first');
  const bare = path.join(root, 'origin.git');
  git(root, 'clone', '-q', '--bare', source, bare);

  const view = page.locator('#git-sidebar');
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  await command(pane, `Set-Location '${made}'; Write-Output ('GV7' + '_MADE')`, 'GV7_MADE');
  await showSidebarView(page, 'Git');
  await expect(view.getByRole('heading', { name: 'Git 저장소가 아닙니다' })).toBeVisible({
    timeout: 15000,
  });
  await view.getByRole('button', { name: '저장소 만들기', exact: true }).click();
  await dialog('저장소 만들기').getByRole('button', { name: '만들기', exact: true }).click();
  await expect.poll(() => existsSync(path.join(made, '.git'))).toBe(true);
  await expect(view.getByRole('heading', { name: 'Git 저장소가 아닙니다' })).toHaveCount(0, {
    timeout: 15000,
  });
  console.log('PASS this PC: a folder that is not a repository becomes one with git init');

  await command(pane, `Set-Location '${into}'; Write-Output ('GV7' + '_INTO')`, 'GV7_INTO');
  await view.getByRole('button', { name: 'Git 새로 고침' }).click();
  await expect(view.getByRole('heading', { name: 'Git 저장소가 아닙니다' })).toBeVisible({
    timeout: 15000,
  });
  await view.getByRole('button', { name: '복제…', exact: true }).click();
  const form = dialog('저장소 복제');
  await form.getByRole('textbox', { name: 'URL' }).fill(bare);
  await expect(form.getByRole('textbox', { name: '폴더 이름' })).toHaveValue('origin');
  await form.getByRole('button', { name: '복제', exact: true }).click();
  // A shell that does not report its prompts asks before the line is typed.
  const ask = dialog('터미널에 입력');
  if (await ask.isVisible({ timeout: 3000 }).catch(() => false))
    await ask.getByRole('button', { name: '입력', exact: true }).click();
  const target = path.join(into, 'origin');
  await expect
    .poll(() => existsSync(path.join(target, 'from-bare.txt')), { timeout: 30000 })
    .toBe(true);
  // As a user would: the clone is left to end, then the file view is looked at.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await showSidebarView(page, '파일');
  const files = page.getByRole('complementary', { name: '로컬 파일 탐색' });
  const shown = () => files.getByLabel('로컬 경로', { exact: true }).getAttribute('data-path');
  console.log(`INFO this PC: after the clone the file view shows ${await shown()}`);
  await expect.poll(shown, { timeout: 10000 }).toBe(target);
  console.log('PASS this PC: a clone typed in the tab ends with the file view in its folder');
}
