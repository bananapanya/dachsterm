// GV.1–GV.4 on this PC and in WSL: one changed line staged from the diff tab, the file's history,
// the margin's change marks and the line author at the end of the cursor's line. Run by
// `test-local-native.mjs` with `--git-diff-only` after the GE.8 steps, or alone with
// `--git-lines-only` (`npm run test:git-lines`). Each repository is a scratch one.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cdLine, mac } from './lib/local-shell.mjs';
import { showSidebarView } from './native-workspace.mjs';

const cell = '.pane-cell:not([hidden]) ';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const before = 'a\nb\nc\nd\ne\nf\ng\nh\n';
const after = 'a\nB\nc\nd\ne\nf\nG\nh\n';

/** Chooses an entry of the editor's own menu, opened on the line that reads `text`. */
async function editorMenu(page, lines, text, item) {
  await lines.getByText(text, { exact: true }).click();
  await lines.getByText(text, { exact: true }).click({ button: 'right' });
  const entry = page.getByRole('menuitem', { name: item, exact: true });
  await expect(entry).toBeVisible();
  // The editor's menu takes a click only 100ms after it is drawn.
  await sleep(200);
  await entry.click();
}

/**
 * The steps on a repository whose `lines.txt` has one commit, `gv lines`, and B and G changed in
 * the working tree. `git` runs the repository's own git and returns what it prints.
 */
async function checkLines(page, where, git) {
  const view = page.locator('#git-sidebar');
  const row = (group, name) =>
    view.getByRole('region', { name: group, exact: true }).locator('.git-row').filter({
      hasText: name,
    });
  const menu = (name) => page.getByRole('menuitem', { name, exact: true }).click();
  await showSidebarView(page, 'Git');
  await view.getByRole('button', { name: 'Git 새로 고침' }).click();
  await expect(row('변경', 'lines.txt')).toHaveCount(1, { timeout: 15000 });

  // GV.1: one of the two changes, through `git apply --cached` with the patch on its input.
  await row('변경', 'lines.txt').click();
  const right = page.locator(`${cell}.editor.modified .view-lines:not(.line-delete)`);
  await expect(right).toContainText('G', { timeout: 30000 });
  await editorMenu(page, right, 'B', '이 변경 stage');
  await expect.poll(() => git('diff --cached -U0 -- lines.txt')).toContain('+B');
  assert(!git('diff --cached -- lines.txt').includes('+G'), `${where}: line G was staged too`);
  console.log(`PASS ${where}: one changed line staged from the diff tab`);

  // GV.4: the file's commits, and one of them opened.
  await row('변경', 'lines.txt').click({ button: 'right' });
  await menu('파일 기록');
  const history = view.getByRole('list', { name: '이 파일을 바꾼 커밋' });
  await expect(history.locator('.git-row-name')).toHaveText(['gv lines'], { timeout: 15000 });
  await history.getByRole('button', { name: 'gv lines' }).dblclick();
  const commitTab = page.locator('.tab-strip [role="tab"]').filter({ hasText: /^lines\.txt \(/ });
  await expect(commitTab).toHaveCount(1);
  await commitTab.click({ button: 'right' });
  await menu('탭 닫기');
  await expect(commitTab).toHaveCount(0);
  await view.getByRole('button', { name: '파일 기록 닫기' }).click();
  console.log(`PASS ${where}: the file's history lists its commit and opens it`);

  // GV.2: against the index, only G is still a change.
  await row('변경', 'lines.txt').click({ button: 'right' });
  await menu('파일 열기');
  const tab = page.locator('[data-file-tab]:visible');
  await expect(tab).toHaveCount(1);
  await expect(tab.locator('.editor-change-modified')).toHaveCount(1, { timeout: 15000 });
  await expect(tab.locator('.editor-change-added')).toHaveCount(0);
  console.log(`PASS ${where}: the file tab marks the change not yet staged`);

  // GV.3: the author of the cursor's line after its end, and in the status bar.
  const lines = tab.locator('.view-lines');
  await editorMenu(page, lines, 'a', '줄별 작성자 보기');
  await expect(tab.locator('.editor-end-note')).toContainText('gv lines', { timeout: 30000 });
  await expect(page.locator('.status-bar .status-blame')).toContainText('gv lines');
  await lines.getByText('G', { exact: true }).click();
  await expect(tab.locator('.editor-end-note')).toContainText('아직 커밋되지 않음');
  await editorMenu(page, lines, 'a', '줄별 작성자 숨기기');
  await expect(tab.locator('.editor-end-note')).toHaveCount(0);
  console.log(`PASS ${where}: the line author shows after the line and in the status bar`);

  await page.getByRole('button', { name: 'lines.txt 탭 닫기', exact: true }).click();
  await page
    .getByRole('button', { name: 'lines.txt ↔ 인덱스 탭 닫기', exact: true })
    .click()
    .catch(() => {
      // A preview tab is replaced rather than kept, and may already be gone.
    });
}

export async function checkLinesThisPc(page, command, pane, directory) {
  const repo = path.join(await realpath(directory), 'lines repo');
  await mkdir(repo, { recursive: true });
  const run = (...args) => {
    const done = spawnSync(
      'git',
      ['-C', repo, '-c', 'user.name=p', '-c', 'user.email=p@example.invalid', ...args],
      { encoding: 'utf8' },
    );
    assert.equal(done.status, 0, done.stderr);
    return done.stdout;
  };
  const git = (args) => run(...args.split(' '));
  git('init -q -b gv');
  git('config core.autocrlf false');
  await writeFile(path.join(repo, 'lines.txt'), before);
  git('add lines.txt');
  run('commit', '-q', '--no-gpg-sign', '-m', 'gv lines');
  await writeFile(path.join(repo, 'lines.txt'), after);
  await command(pane, cdLine(repo, 'LINES_HERE'), 'LINES_HERE');
  await checkLines(page, 'this PC', git);
}

export async function checkLinesWsl(page, command, { linux, title }) {
  const wsl = (script) => {
    const done = spawnSync('wsl.exe', ['-d', title, '--', 'sh', '-c', script], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout;
  };
  const repo = wsl('mktemp -d').trim();
  wsl(
    `cd ${repo} && git init -q -b gv && printf '${before.replaceAll('\n', '\\n')}' > lines.txt && ` +
      `git add lines.txt && git -c user.name=p -c user.email=p@example.invalid commit -q ` +
      `--no-gpg-sign -m 'gv lines' && printf '${after.replaceAll('\n', '\\n')}' > lines.txt`,
  );
  try {
    await command(linux, `cd ${repo} && printf 'LINES%s\\n' _WSL`, 'LINES_WSL');
    await checkLines(page, 'WSL', (args) => wsl(`git -C ${repo} ${args}`));
  } finally {
    wsl(`rm -rf ${repo}`);
  }
}

export async function checkGitLines(page, command, pane, directory, openWsl) {
  await checkLinesThisPc(page, command, pane, directory);
  await showSidebarView(page, '연결');
  const wsl = await openWsl();
  if (!wsl) {
    console.log(
      mac
        ? 'SKIP WSL line steps: macOS has no WSL.'
        : 'WSL user distribution absent: WSL line steps pending.',
    );
    return;
  }
  await checkLinesWsl(page, command, wsl);
}
