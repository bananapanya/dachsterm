// Command boundaries (DX.9), Git status (DX.5), change review (DX.6), the agent list (DX.8) and
// starting an agent (DX.7) in the real app against the OpenSSH fixture. Runs from the first SSH tab,
// whose Bash 5.2 has the session hook.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  chooseProfileMenu,
  chooseSectionMenu,
  chooseTabMenu,
  openSettings,
  showSidebarView,
} from './native-workspace.mjs';
import { closeWindow, mac } from './lib/local-shell.mjs';
import { verifyMergeConflict } from './lib/git-conflict-stage.mjs';

const repo = '/tmp/dachsterm-git-ui';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function verifyDeveloperWorkflow({
  page,
  pane,
  docker,
  probe,
  command,
  screenshots,
  connectNewTab,
  invoke,
  setStage,
}) {
  const container = probe('CONTAINER');
  const shell = (script) => docker(['exec', '-u', 'probe', container, 'sh', '-c', script]).trim();
  const viewport = () => pane().locator('.xterm-accessibility-tree').innerText();
  const failed = () => pane().locator('.command-failed');

  setStage('DX.9 failed command marks');
  await command('cd /tmp');
  await expect.poll(() => failed().count()).toBe(0);
  await command('false');
  await expect(failed()).toHaveCount(1);
  await expect(failed().first()).toHaveAttribute('title', '실패한 명령 · 종료 코드 1');
  // An empty line repeats the last code at its prompt, and is not a failed command.
  await pane().locator('.xterm-helper-textarea').press('Enter');
  await command('true');
  await command('(exit 3)');
  await expect(failed()).toHaveCount(2);
  await expect(failed().last()).toHaveAttribute('title', '실패한 명령 · 종료 코드 3');
  console.log('PASS native failed commands marked with their code, empty line and success not');

  setStage('DX.9 prompt jump');
  await command("printf 'JUMP_TOP\\n'; seq 1 200");
  await expect.poll(viewport).toContain('200');
  assert(!(await viewport()).includes('JUMP_TOP'));
  await pane().locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Control+Shift+ArrowUp');
  await expect.poll(viewport).toContain('JUMP_TOP');
  await page.keyboard.press('Control+Shift+ArrowDown');
  await expect.poll(viewport).not.toContain('JUMP_TOP');
  console.log('PASS native Ctrl+Shift+Up/Down moves between prompts');

  setStage('DX.5 Git status');
  const hook = `${repo}-fsmonitor`;
  shell(
    `rm -rf ${repo} ${hook}*; mkdir -p ${repo}/src && cd ${repo} && git init -q && ` +
      `git checkout -q -b main && git config user.email p@example.invalid && ` +
      `git config user.name p && echo a > a.txt && echo s > src/s.txt && git add . && ` +
      `git commit -qm init && echo b >> a.txt && echo s >> src/s.txt && echo n > new.txt && ` +
      `printf '#!/bin/sh\\ntouch "$0.ran"\\n' > ${hook} && chmod +x ${hook} && ` +
      `git config core.fsmonitor ${hook}`,
  );
  const status = page.locator('.status-bar .status-git');
  let failure = null;
  const ran = () => shell(`test -e ${hook}.ran && echo ran || echo none`) === 'ran';
  try {
    await command(`cd ${repo}`);
    await expect(status).toHaveText('main ●3', { timeout: 15000 });
    await expect(status).toHaveAttribute('aria-label', 'Git main, 변경 3개. Git 보기 열기');
    await expect(status).toHaveAttribute('title', /업스트림 없음/);
    const tab = page.locator('.tab-strip .session-tab.selected [role="tab"]').first();
    await expect(tab).toHaveAttribute('aria-label', /Git main, 변경 3개/);
    await expect(tab).toHaveAttribute('title', /저장소 \/tmp\/dachsterm-git-ui/);
    await expect(status).toHaveAttribute('title', /수정 2 · 추적 안 함 1/);
    assert(!ran(), 'the app ran the repository fsmonitor program');
    // A change made in the shell shows at its next prompt, without polling. The user's own
    // `git add` runs the fsmonitor program, so its trace is removed before the next app query.
    await sleep(5200);
    await command(`git add new.txt; rm -f ${hook}.ran`);
    await expect(status).toHaveAttribute('title', /수정 2 · 추가 1/);
    await showSidebarView(page, '파일');
    const row = (name) =>
      page.locator('#file-sidebar .file-tree-row').filter({ hasText: new RegExp(`^${name}`) });
    await expect(row('a.txt').locator('.file-git-mark')).toHaveAttribute('data-mark', 'M');
    await expect(row('new.txt').locator('.file-git-mark')).toHaveAttribute('data-mark', 'A');
    await expect(row('src').locator('.file-git-mark')).toHaveAttribute('data-mark', 'folder');
    assert(!ran(), 'the app ran the repository fsmonitor program');
    console.log('PASS native Git status bar, tab name and tooltip, tree marks, fsmonitor not run');

    setStage('GE.7 Git view');
    await showSidebarView(page, 'Git');
    const gitView = page.locator('#git-sidebar');
    await expect(gitView.locator('.git-view-branch')).toContainText('main', { timeout: 15000 });
    const groupRows = (name) =>
      gitView.getByRole('region', { name, exact: true }).locator('.git-row-name');
    await expect(groupRows('스테이지됨')).toHaveText(['new.txt']);
    await expect(groupRows('변경')).toHaveText(['a.txt', 's.txt']);
    await expect(gitView.locator('.git-row-folder')).toHaveText(['src']);
    assert(!ran(), 'the Git view ran the repository fsmonitor program');
    await showSidebarView(page, '파일');
    console.log('PASS native Git view: staged and changed files of the SSH tab, fsmonitor not run');

    setStage('GE.11 prompt branch');
    await showSidebarView(page, '연결');
    await verifyPromptBranch({ page, pane, command, status, shell, repo, setStage });

    setStage('DX.6 change review and prompt');
    const reviewTab = page.locator('.tab-strip [role="tab"]').filter({ hasText: /^변경 검토 · / });
    const groupsBefore = await page.locator('.tab-strip').count();
    let reviewOpen = false;
    try {
      await pane().locator('.xterm-helper-textarea').focus();
      await page.keyboard.press('Control+Shift+G');
      await expect(reviewTab).toHaveCount(1);
      reviewOpen = true;
      // It opens beside its terminal; zoomed, the file list has room to show as a list.
      await expect(page.locator('.tab-strip')).toHaveCount(groupsBefore + 1);
      await page.keyboard.press('Control+Shift+Enter');
      const review = page.locator('.review-pane');
      await expect(
        review.getByRole('list', { name: '변경 파일' }).locator('.review-path'),
      ).toHaveText(['a.txt', 'new.txt', 'src/s.txt'], { timeout: 15000 });
      await expect(review.locator('.review-mark')).toHaveText(['M', 'A', 'M']);
      await review.getByRole('button', { name: '새 2행 선택', exact: true }).click();
      await review.getByRole('textbox', { name: '의견' }).fill('대문자로 바꾸기');
      await review.getByRole('textbox', { name: '의견' }).press('Enter');
      await page.keyboard.press('Control+Shift+Enter');
      // The shell beside the review. Echo is off in this run, so the pasted text never shows;
      // what shows is whether the line ran.
      const shellScreen = page.locator(
        '.pane-cell:not([hidden]) .terminal-pane:not([hidden]) .xterm-accessibility-tree',
      );
      await expect(shellScreen).toHaveCount(1);
      const errors = async () =>
        ((await shellScreen.innerText()).match(/a\.txt:2: command not found/g) ?? []).length;
      assert.equal(await errors(), 0);
      await review.getByRole('button', { name: /^프롬프트로 보내기 · / }).click();
      await expect(review.getByRole('status')).toHaveText(
        '프롬프트에 넣었습니다. 내용을 확인한 뒤 Enter를 누르세요.',
      );
      await sleep(1500);
      // Had the app pressed Enter, bash would already have refused the line.
      assert.equal(await errors(), 0, 'the comment ran before Enter');
      // The text waits at the prompt: the user's own Enter runs exactly that line.
      await expect(pane().locator('.xterm-helper-textarea')).toBeFocused();
      await pane().locator('.xterm-helper-textarea').press('Enter');
      await expect.poll(errors).toBe(1);
      assert(!ran(), 'the review ran the repository fsmonitor program');
      await reviewTab.click({ button: 'right' });
      await page.getByRole('menuitem', { name: '탭 닫기', exact: true }).click();
      await expect(reviewTab).toHaveCount(0);
      reviewOpen = false;
      await expect(page.locator('.tab-strip')).toHaveCount(groupsBefore);
      console.log(
        'PASS native change review: list, line comment pasted without Enter, fsmonitor not run',
      );
    } catch (error) {
      await page.screenshot({ path: path.join(screenshots, 'review-failure.png') });
      throw error;
    } finally {
      // A failed check must not leave the review focused, where the cleanup has no terminal.
      if (reviewOpen) {
        await page.keyboard.press('Escape');
        await reviewTab.click({ button: 'right' }).catch(() => {});
        await page
          .getByRole('menuitem', { name: '탭 닫기', exact: true })
          .click()
          .catch(() => {});
      }
    }

    setStage('DX.5 quiet outside a repository and without Git');
    await command('cd /tmp');
    await expect(status).toHaveCount(0, { timeout: 15000 });
    docker(['exec', container, 'mv', '/usr/bin/git', '/usr/bin/git.hidden']);
    try {
      await command(`cd ${repo}/src`);
      await sleep(2000);
      await expect(status).toHaveCount(0);
      await expect(page.locator('.status-bar .status-message')).not.toContainText('Git');
    } finally {
      docker(['exec', container, 'mv', '/usr/bin/git.hidden', '/usr/bin/git']);
    }
    console.log('PASS native Git status stays hidden outside a repository and without Git');
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    shell(`rm -rf ${repo} ${hook} ${hook}.ran`);
    // After a failure the cleanup may fail too; the first error is the one to report.
    const cleanup = async () => {
      await command('cd /tmp');
      await showSidebarView(page, '연결');
    };
    if (failure) await cleanup().catch(() => {});
    else await cleanup();
  }
  await verifyGitWrite({ page, pane, command, shell, setStage });
  await verifyMergeConflict({ page, command, shell, setStage });
  await verifyAgentList({ page, pane, command, connectNewTab, invoke, setStage });
}

/**
 * GE.9: each action of the Git view in the real app, read back with the server's own git. Also run
 * alone by test-native.mjs with `--git-write-only` (`npm run test:git-write:ssh`).
 */
export async function verifyGitWrite({ page, pane, command, shell, setStage }) {
  const terminalKey = await page
    .locator('.tab-strip[data-focused-group="true"] .session-tab.selected')
    .getAttribute('data-tab-key');
  const work = '/tmp/dachsterm-git-write';
  const remote = `${work}-remote.git`;
  const git = (args) => shell(`git -C ${work} ${args}`);
  const view = page.locator('#git-sidebar');
  const rows = (name) => view.getByRole('region', { name, exact: true }).locator('.git-row-name');
  const row = (name, file) =>
    view.getByRole('region', { name, exact: true }).locator('.git-row').filter({ hasText: file });
  const menu = (name) => page.getByRole('menuitem', { name, exact: true }).click();
  const more = async (item) => {
    await view.getByRole('button', { name: 'Git 더 보기' }).click();
    await menu(item);
  };
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const error = view.locator('.git-view-error');
  const textarea = pane().locator('.xterm-helper-textarea');
  shell(
    `rm -rf ${work} ${remote}; mkdir -p ${work} && git init -q --bare ${remote} && cd ${work} && ` +
      `git init -q && git checkout -q -b main && git config user.email p@example.invalid && ` +
      `git config user.name p && echo a > edit.txt && echo a > gone.txt && git add . && ` +
      `git commit -qm init && git remote add origin ${remote} && git push -q -u origin main && ` +
      `echo b > edit.txt && echo b > gone.txt && echo n > 'new [1].txt' && echo n > 'new 1.txt'`,
  );
  try {
    setStage('GE.9 stage and commit');
    await command(`cd ${work}`);
    await showSidebarView(page, 'Git');
    await expect(rows('변경')).toHaveText(['edit.txt', 'gone.txt'], { timeout: 15000 });
    await row('변경', 'edit.txt').click({ button: 'right' });
    await menu('스테이지');
    await expect(rows('스테이지됨')).toHaveText(['edit.txt']);
    assert.equal(git('diff --cached --name-only'), 'edit.txt');
    await row('스테이지됨', 'edit.txt').click({ button: 'right' });
    await menu('스테이지 취소');
    await expect(rows('스테이지됨')).toHaveCount(0);
    await row('변경', 'edit.txt').click({ button: 'right' });
    await menu('스테이지');
    await expect(rows('스테이지됨')).toHaveText(['edit.txt']);
    const message = view.getByRole('textbox', { name: '커밋 메시지' });
    await message.fill('첫 커밋 ge9');
    await message.press('Control+Enter');
    await expect(rows('스테이지됨')).toHaveCount(0);
    await expect(message).toHaveValue('');
    assert.equal(git('log -1 --format=%s'), '첫 커밋 ge9');
    await message.fill('고친 커밋 ge9');
    await view.getByRole('button', { name: '커밋 더 보기' }).click();
    await menu('이전 커밋 고치기 (--amend)');
    await expect(message).toHaveValue('');
    assert.equal(git('log -1 --format=%s'), '고친 커밋 ge9');
    assert.equal(git('rev-list --count HEAD'), '2');
    console.log('PASS native Git view stage, unstage, commit and amend on the SSH tab');

    setStage('GE.9 discard');
    await row('변경', 'gone.txt').click({ button: 'right' });
    await menu('변경 버리기…');
    const discard = dialog('변경 버리기');
    await expect(discard.getByRole('list', { name: '대상 파일' })).toHaveText('gone.txt');
    await expect(discard.getByRole('button', { name: '취소', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(discard).toHaveCount(0);
    assert.equal(shell(`cat ${work}/gone.txt`), 'b');
    await row('변경', 'gone.txt').click({ button: 'right' });
    await menu('변경 버리기…');
    await discard.getByRole('button', { name: '변경 버리기', exact: true }).click();
    await expect(rows('변경')).toHaveCount(0);
    assert.equal(shell(`cat ${work}/gone.txt`), 'a');
    await row('추적 안 함', 'new [1].txt').click({ button: 'right' });
    await menu('파일 삭제…');
    await dialog('추적 안 함 파일 삭제').getByRole('button', { name: '삭제', exact: true }).click();
    await expect(rows('추적 안 함')).toHaveText(['new 1.txt']);
    assert.equal(shell(`ls ${work}/new*`), `${work}/new 1.txt`);
    console.log('PASS native discard asks with Cancel chosen, and a name is not a pattern');

    setStage('GE.9 branch, tag and stash');
    await more('새 브랜치…');
    await dialog('새 브랜치').getByRole('textbox', { name: '이름' }).fill('ge9/작업');
    await dialog('새 브랜치').getByRole('button', { name: '만들고 전환' }).click();
    await expect(view.locator('.git-view-branch')).toContainText('ge9/작업', { timeout: 15000 });
    await more('브랜치 전환…');
    await dialog('브랜치 전환').getByRole('option', { name: 'main', exact: true }).click();
    await expect(view.locator('.git-view-branch')).toContainText('main', { timeout: 15000 });
    assert.equal(git('symbolic-ref --short HEAD'), 'main');
    await more('태그…');
    await dialog('태그').getByRole('textbox', { name: '이름' }).fill('v9');
    await dialog('태그').getByRole('button', { name: '태그 만들기' }).click();
    await expect.poll(() => git('tag -l v9')).toBe('v9');
    await more('stash 넣기…');
    await dialog('stash 넣기').getByRole('checkbox', { name: '추적 안 함 파일 포함' }).check();
    await dialog('stash 넣기').getByRole('button', { name: '넣기', exact: true }).click();
    await expect(rows('추적 안 함')).toHaveCount(0);
    assert.equal(git('stash list --format=%gs').includes('WIP'), true);
    await more('stash 꺼내기');
    await expect(rows('추적 안 함')).toHaveText(['new 1.txt']);
    assert.equal(git('stash list'), '');
    console.log('PASS native branch, checkout, tag and stash through their dialogs');

    setStage('GE.9 terminal actions');
    await more('push');
    await expect
      .poll(() => shell(`git --git-dir ${remote} log -1 --format=%s main`))
      .toBe('고친 커밋 ge9');
    await expect(textarea).toBeFocused();
    await command("printf 'AFTER%s\\n' _PUSH");
    await expect
      .poll(() => pane().locator('.xterm-accessibility-tree').innerText())
      .toContain('AFTER_PUSH');
    await more('fetch');
    await command("printf 'AFTER%s\\n' _FETCH");
    await expect
      .poll(() => pane().locator('.xterm-accessibility-tree').innerText())
      .toContain('AFTER_FETCH');
    console.log('PASS native fetch and push are typed at the prompt of the tab');

    setStage('GE.9 busy terminal');
    await textarea.pressSequentially('sleep 4');
    await textarea.press('Enter');
    await more('pull');
    await expect(error).toHaveText('터미널이 사용 중입니다.');
    await sleep(4500);

    // What the user has half typed is not added to. Echo is off in this run, and without echo the
    // text never reaches the screen. The typing waits for the prompt after this command.
    setStage('GE.9 half-typed input');
    const screen = () => pane().locator('.xterm-accessibility-tree').innerText();
    await command("stty echo; printf 'ECHO%s\\n' _ON");
    await expect.poll(screen).toContain('ECHO_ON');
    await sleep(500);
    await textarea.pressSequentially('echo half');
    await expect.poll(screen).toContain('echo half');
    await more('fetch');
    await expect(error).toHaveText('터미널 프롬프트에 입력 중인 글자가 있습니다.');
    await textarea.press('Control+U');
    await command('stty -echo');
    console.log('PASS native a running command and half-typed text block the terminal actions');

    setStage('GE.9 force push');
    git('commit --amend -qm rewritten --allow-empty');
    await more('push 강제(안전)…');
    const force = dialog('강제 push');
    await expect(force.getByRole('button', { name: '취소', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(force).toHaveCount(0);
    await sleep(500);
    assert.equal(shell(`git --git-dir ${remote} log -1 --format=%s main`), '고친 커밋 ge9');
    await more('push 강제(안전)…');
    await force.getByRole('button', { name: '강제 push', exact: true }).click();
    await expect
      .poll(() => shell(`git --git-dir ${remote} log -1 --format=%s main`))
      .toBe('rewritten');
    console.log('PASS native force push uses --force-with-lease after its confirmation');

    setStage('GV.5 branch, tag, stash and commit management');
    await verifyGitManage({ page, view, git, shell, work, remote, rows, row, menu, dialog });
    setStage('AW.6 worktrees');
    await verifyWorktrees({ view, git, shell, work, menu, dialog });
    setStage('GV.4 file history and branch compare');
    await verifyFileHistory({ page, view, git, shell, work, rows, row, menu, dialog });
    await verifyLineStage({ page, view, git, shell, work, row, dialog, setStage });
    await verifyChangeMarks({ page, view, git, shell, work, row, menu, dialog, setStage });
    // The file checks can leave a diff tab active. The next command is entered in the SSH shell.
    await page.locator(`[data-tab-key="${terminalKey}"]`).getByRole('tab').click();
    await verifyRemotes({ view, shell, command, menu, dialog, setStage });
  } finally {
    shell(`rm -rf ${work} ${remote}`);
    await command('cd /tmp').catch(() => {});
    await showSidebarView(page, '연결').catch(() => {});
  }
}

/** GV.1: chosen lines staged, discarded and unstaged from the diff tab, read back with git. */
async function verifyLineStage({ page, view, git, shell, work, row, dialog, setStage }) {
  const file = `${work}/lines.txt`;
  const lines = (text) => [...text].join('\\n') + '\\n';
  shell(
    `cd ${work} && printf '${lines('abcdefgh')}' > lines.txt && git add -f lines.txt && ` +
      `git commit -qm lines && printf '${lines('aBcdefGh')}' > lines.txt`,
  );
  const diff = page.locator(`[data-diff-tab="${file}"]:visible`);
  const right = diff.locator('.editor.modified .view-lines:not(.line-delete)');
  const lineMenu = async (text, item) => {
    await right.getByText(text, { exact: true }).click({ button: 'right' });
    const entry = page.getByRole('menuitem', { name: item, exact: true });
    await expect(entry).toBeVisible();
    // The editor's menu takes a click only 100ms after it is drawn.
    await sleep(200);
    await entry.click();
  };
  try {
    setStage('GV.1 chosen lines');
    await view.getByRole('button', { name: 'Git 새로 고침' }).click();
    await row('변경', 'lines.txt').click();
    await lineMenu('B', '이 변경 stage');
    await expect.poll(() => git('diff --cached -U0 -- lines.txt')).toContain('+B');
    assert(!git('diff --cached -- lines.txt').includes('+G'), 'line G was staged too');
    await lineMenu('G', '이 변경 되돌리기…');
    await dialog('작업 트리의 변경 되돌리기')
      .getByRole('button', { name: '되돌리기', exact: true })
      .click();
    await expect.poll(() => shell(`cat ${file}`).split('\n').join('')).toBe('aBcdefgh');
    await row('스테이지됨', 'lines.txt').click();
    await lineMenu('B', '이 변경 unstage');
    await expect.poll(() => git('diff --cached --name-only')).toBe('');
    console.log('PASS native chosen lines staged, discarded and unstaged from the SSH diff tab');
  } finally {
    shell(`cd ${work} && git reset -q -- lines.txt; git checkout -q -- lines.txt`);
  }
}

/** GV.2: the file tab's change marks, one change staged and one discarded from its preview. */
async function verifyChangeMarks({ page, view, git, shell, work, row, menu, dialog, setStage }) {
  const file = `${work}/marks.txt`;
  const lines = (text) => [...text].join('\\n') + '\\n';
  shell(
    `cd ${work} && printf '${lines('abcdefgh')}' > marks.txt && git add -f marks.txt && ` +
      `git commit -qm marks && printf '${lines('aBcdefGhi')}' > marks.txt`,
  );
  const tab = page.locator(`[data-file-tab="${file}"]:visible`);
  const marks = (kind) => tab.locator(`.editor-change-${kind}`);
  // The start of a mark: Monaco's folding control takes the rest of the strip.
  const press = (kind) =>
    marks(kind)
      .first()
      .click({ position: { x: 1, y: 4 } });
  const peek = tab.getByRole('region', { name: '변경 미리보기' });
  try {
    setStage('GV.2 change marks');
    await view.getByRole('button', { name: 'Git 새로 고침' }).click();
    await row('변경', 'marks.txt').click({ button: 'right' });
    await menu('파일 열기');
    await expect(marks('modified')).toHaveCount(2, { timeout: 15000 });
    await expect(marks('added')).toHaveCount(1);
    await press('modified');
    await expect(peek).toContainText('변경 1/3');
    await peek.getByRole('button', { name: '이 변경 stage', exact: true }).click();
    await expect.poll(() => git('diff --cached -U0 -- marks.txt')).toContain('+B');
    assert(!git('diff --cached -- marks.txt').includes('+G'), 'line G was staged too');
    await expect(marks('modified')).toHaveCount(1);
    await press('added');
    await peek.getByRole('button', { name: '이 변경 되돌리기…', exact: true }).click();
    await dialog('작업 트리의 변경 되돌리기')
      .getByRole('button', { name: '되돌리기', exact: true })
      .click();
    // Git takes the file away and writes it again, so one read may find none.
    await expect.poll(() => shell(`cat ${file} || true`).split('\n').join('')).toBe('aBcdefGh');
    // The tab reads the file again, so the line Git removed is gone from it as well.
    await expect(marks('added')).toHaveCount(0);
    await expect(marks('modified')).toHaveCount(1);
    console.log('PASS native change marks staged and discarded from the SSH file tab');
  } finally {
    await page
      .getByRole('button', { name: 'marks.txt 탭 닫기' })
      .click()
      .catch(() => {});
    shell(`cd ${work} && git reset -q -- marks.txt; git checkout -q -- marks.txt`);
  }
}

/**
 * GV.7: a local bare repository added as a remote, then the branch published and synced. Also run
 * alone by test-native.mjs with `--git-remote-only` (`npm run test:git-remote:ssh`).
 */
export async function verifyRemotes({ view, shell, command, menu, dialog, setStage }) {
  const repo = '/tmp/dachsterm-git-remote';
  const bare = `${repo}-bare.git`;
  const branch = 'gv7/게시';
  const git = (args) => shell(`git -C ${repo} ${args}`);
  const pushed = () => shell(`git --git-dir ${bare} log -1 --format=%s ${branch}`);
  const more = async (item) => {
    await view.getByRole('button', { name: 'Git 더 보기' }).click();
    await menu(item);
  };
  shell(
    `rm -rf ${repo} ${bare}; git init -q --bare ${bare} && mkdir -p ${repo} && cd ${repo} && ` +
      `git init -q && git checkout -q -b ${branch} && git config user.email p@example.invalid && ` +
      `git config user.name p && echo a > a.txt && git add . && git commit -qm first`,
  );
  try {
    setStage('GV.7 remote add');
    await command(`cd ${repo}`);
    await expect(view.locator('.git-view-branch')).toContainText(branch, { timeout: 15000 });
    await more('원격 관리…');
    const manage = dialog('원격 관리');
    await manage.getByRole('button', { name: '원격 추가…' }).click();
    const add = dialog('원격 추가');
    const url = add.getByRole('textbox', { name: 'URL' });
    await url.fill('https://u:pw@example.invalid/x.git');
    await add.getByRole('button', { name: '추가', exact: true }).click();
    await expect(add.getByRole('alert')).toContainText('비밀번호나 토큰');
    await url.fill(bare);
    await add.getByRole('button', { name: '추가', exact: true }).click();
    await expect(manage.getByRole('button', { name: 'origin 원격 작업' })).toContainText(bare);
    assert.equal(git('remote get-url origin'), bare);
    await manage.getByRole('button', { name: '닫기', exact: true }).click();

    setStage('GV.7 publish');
    await more('push');
    await expect.poll(pushed).toBe('first');
    await expect.poll(() => git('rev-parse --abbrev-ref @{upstream}')).toBe(`origin/${branch}`);

    setStage('GV.7 sync');
    git('commit -qam second --allow-empty');
    await sleep(1000);
    // Sync waits for the view to read the upstream the publish set.
    const sync = view.page().getByRole('menuitem', { name: /^동기화/ });
    await expect
      .poll(async () => {
        await view.getByRole('button', { name: 'Git 새로 고침' }).click();
        await view.getByRole('button', { name: 'Git 더 보기' }).click();
        if (await sync.isEnabled()) return true;
        await view.page().keyboard.press('Escape');
        return false;
      })
      .toBe(true);
    await sync.click();
    await expect.poll(pushed).toBe('second');
    console.log('PASS native remote add refuses a password URL, then publish -u and sync typed');
  } finally {
    shell(`rm -rf ${repo} ${bare}`);
  }
}

/** GV.5: the right-click management actions, on the repository `verifyGitWrite` left behind. */
async function verifyGitManage({ page, view, git, shell, work, remote, rows, row, menu, dialog }) {
  const refresh = () => view.getByRole('button', { name: 'Git 새로 고침' }).click();
  const fromPicker = async (name, item) => {
    await view.locator('.git-view-branch').click();
    // A remote branch's row also names its hint, so the row is found by its name's own text.
    const option = dialog('브랜치 전환')
      .getByRole('option')
      .filter({ has: page.getByText(name, { exact: true }) });
    await option.click({ button: 'right' });
    await menu(item);
  };
  const remoteGit = (args) => shell(`git --git-dir ${remote} ${args}`);

  await fromPicker('ge9/작업', '이름 바꾸기…');
  await dialog('브랜치 이름 바꾸기').getByRole('textbox', { name: '새 이름' }).fill('gv5-renamed');
  await dialog('브랜치 이름 바꾸기')
    .getByRole('button', { name: '이름 바꾸기', exact: true })
    .click();
  await expect.poll(() => git('branch --list gv5-renamed')).toContain('gv5-renamed');
  shell(
    `cd ${work} && git checkout -q -b gv5-side && echo s > side.txt && git add side.txt && ` +
      `git commit -qm side && git checkout -q main`,
  );
  await fromPicker('gv5-side', '삭제…');
  await dialog('브랜치 삭제').getByRole('button', { name: '삭제', exact: true }).click();
  await dialog('브랜치 강제 삭제').getByRole('button', { name: '강제 삭제 (-D)' }).click();
  await expect.poll(() => git('branch --list gv5-side')).toBe('');
  // The force push above rewrote main's last commit, so the renamed branch's commit is no longer
  // in main and -d would refuse it. Pointed at main, it is merged and -d alone deletes it.
  git('branch -f gv5-renamed main');
  await fromPicker('gv5-renamed', '삭제…');
  await dialog('브랜치 삭제').getByRole('button', { name: '삭제', exact: true }).click();
  await expect.poll(() => git('branch --list gv5-renamed')).toBe('');
  console.log('PASS native branch rename, delete with -d, and -D only after its own question');

  shell(`cd ${work} && git push -q origin main:gv5-remote && git fetch -q`);
  await fromPicker('origin/gv5-remote', '원격에서 삭제…');
  const remoteDelete = dialog('원격 브랜치 삭제');
  await expect(remoteDelete.locator('pre')).toHaveText('git push origin --delete gv5-remote');
  await remoteDelete.getByRole('button', { name: '원격에서 삭제', exact: true }).click();
  await expect.poll(() => remoteGit('branch --list gv5-remote')).toBe('');
  await fromPicker('v9', '원격에 push (origin)');
  await expect.poll(() => remoteGit('tag -l v9')).toBe('v9');
  await fromPicker('v9', '삭제…');
  await dialog('태그 삭제').getByRole('button', { name: '삭제', exact: true }).click();
  await expect.poll(() => git('tag -l v9')).toBe('');
  console.log('PASS native remote branch delete and tag push typed in the terminal, tag delete');

  shell(`echo c >> ${work}/edit.txt`);
  await refresh();
  await expect(rows('변경')).toHaveText(['edit.txt'], { timeout: 15000 });
  await row('변경', 'edit.txt').click({ button: 'right' });
  await menu('이 파일만 stash');
  await expect(rows('변경')).toHaveCount(0);
  const stash = view.getByRole('region', { name: 'stash', exact: true });
  await stash.locator('.git-stash-row').first().click({ button: 'right' });
  await menu('꺼내기');
  await expect(rows('변경')).toHaveText(['edit.txt']);
  assert.equal(git('stash list'), '');
  await expect(stash).toHaveCount(0);
  console.log('PASS native one file stashed from its row and popped from the stash group');

  shell(`cd ${work} && echo u > undo.txt && git add undo.txt && git commit -qm undo-me`);
  await refresh();
  await view.getByRole('button', { name: '커밋 더 보기' }).click();
  await menu('마지막 커밋 취소…');
  const undo = dialog('마지막 커밋 취소');
  await expect(undo.getByRole('note')).toHaveCount(0);
  await undo.getByRole('button', { name: '커밋 취소', exact: true }).click();
  await expect.poll(() => git('log -1 --format=%s')).toBe('rewritten');
  await expect(rows('스테이지됨')).toHaveText(['undo.txt']);
  console.log('PASS native undo of an unpushed commit leaves its changes staged');

  await row('추적 안 함', 'new 1.txt').click({ button: 'right' });
  await menu('.gitignore에 추가…');
  const ignore = dialog('.gitignore에 추가');
  await ignore.getByRole('radio', { name: /이 확장자의 모든 파일/ }).check();
  await ignore.getByRole('button', { name: '추가', exact: true }).click();
  await expect.poll(() => shell(`cat ${work}/.gitignore`)).toBe('*.txt');
  await expect(page.locator('#git-sidebar').getByText('new 1.txt')).toHaveCount(0);
  console.log('PASS native .gitignore line added on the server');
}

/**
 * GV.4: a renamed file's history in the sidebar, one commit and two commits compared in diff tabs,
 * and a branch compared with the current one in the change review.
 */
async function verifyFileHistory({ page, view, git, shell, work, rows, row, menu, dialog }) {
  const refresh = () => view.getByRole('button', { name: 'Git 새로 고침' }).click();
  const tabs = page.locator('.tab-strip [role="tab"]');
  const closeTab = async (tab) => {
    await tab.click({ button: 'right' });
    await menu('탭 닫기');
    await expect(tab).toHaveCount(0);
  };
  // GV.5 left a .gitignore of `*.txt`, so new files are added with -f.
  shell(
    `cd ${work} && echo 1 > gv4-old.txt && git add -f gv4-old.txt && git commit -qm 'gv4 처음' && ` +
      `git mv gv4-old.txt 'gv4 새 이름.txt' && git commit -qm 'gv4 이름 변경' && ` +
      `echo 2 >> 'gv4 새 이름.txt' && git commit -qam 'gv4 수정' && echo 3 >> 'gv4 새 이름.txt'`,
  );
  await refresh();
  await expect(rows('변경')).toContainText(['gv4 새 이름.txt'], { timeout: 15000 });
  await row('변경', 'gv4 새 이름.txt').click({ button: 'right' });
  await menu('파일 기록');
  const history = view.getByRole('list', { name: '이 파일을 바꾼 커밋' });
  await expect(history.locator('.git-row-name')).toHaveText(
    ['gv4 수정', 'gv4 이름 변경', 'gv4 처음'],
    {
      timeout: 15000,
    },
  );
  await expect(history.locator('.file-history-renamed')).toHaveCount(1);

  // The oldest commit opens under the name the file had then.
  await history.getByRole('button', { name: 'gv4 처음' }).dblclick();
  const first = tabs.filter({ hasText: /^gv4-old\.txt/ });
  await expect(first).toHaveCount(1);
  await expect(page.locator('[data-diff-labels]:visible').first()).toBeVisible();
  await closeTab(first);

  await history.getByRole('button', { name: 'gv4 수정' }).click({ modifiers: ['ControlOrMeta'] });
  await history.getByRole('button', { name: 'gv4 처음' }).click({ modifiers: ['ControlOrMeta'] });
  await history.getByRole('button', { name: 'gv4 처음' }).click({ button: 'right' });
  await menu('선택한 커밋과 비교');
  const pair = tabs.filter({ hasText: /^gv4 새 이름\.txt \(.+ ↔ .+\)/ });
  await expect(pair).toHaveCount(1);
  await closeTab(pair);
  await view.getByRole('button', { name: '파일 기록 닫기' }).click();
  await expect(view.locator('.git-view-branch')).toBeVisible();
  console.log('PASS native file history follows a rename and opens one or two commits');

  shell(
    `cd ${work} && git stash -q && git checkout -q -b gv4-side && echo s > gv4-side.txt && ` +
      `git add -f gv4-side.txt && git commit -qm 'gv4 side' && git checkout -q main && git stash pop -q`,
  );
  await refresh();
  await view.locator('.git-view-branch').click();
  await dialog('브랜치 전환')
    .getByRole('option', { name: 'gv4-side', exact: true })
    .click({ button: 'right' });
  await menu('현재 브랜치와 비교');
  const review = tabs.filter({ hasText: /^gv4-side 비교 · / });
  await expect(review).toHaveCount(1);
  // Beside the terminal the review is narrow, and its files are a drop-down rather than a list.
  const compared = page.locator('.review-pane');
  await expect(compared).toContainText('파일 1개', { timeout: 15000 });
  await expect(compared).toContainText('gv4-side.txt');
  await closeTab(review);
  git('branch -D gv4-side');
  console.log('PASS native a branch compares with the current one from where they parted');
}

/** AW.6: a worktree made from the branch menu, shown in its group, and deleted only when clean. */
async function verifyWorktrees({ view, git, shell, work, menu, dialog }) {
  const path = `${work}-aw6-wt`;
  const refresh = () => view.getByRole('button', { name: 'Git 새로 고침' }).click();
  const group = view.getByRole('region', { name: '작업 트리', exact: true });
  const row = group.locator('.git-worktree-row').filter({ hasText: 'dachsterm-git-write-aw6-wt' });
  shell(`rm -rf ${path}`);
  try {
    await expect(group).toHaveCount(0);
    await view.locator('.git-view-branch').click({ button: 'right' });
    await menu('새 작업 트리…');
    const form = dialog('새 작업 트리');
    await form.getByRole('textbox', { name: '브랜치 이름' }).fill('aw6-wt');
    await expect(form.getByRole('textbox', { name: '경로' })).toHaveValue(path);
    await form.getByRole('button', { name: '만들기', exact: true }).click();
    await expect.poll(() => git('worktree list --porcelain')).toContain(`worktree ${path}`);
    await expect(row).toContainText('aw6-wt', { timeout: 15000 });
    console.log('PASS native worktree made beside the repository from the branch menu');

    shell(`echo u > ${path}/loose.txt`);
    await refresh();
    await row.click({ button: 'right' });
    await menu('작업 트리 삭제…');
    const blocked = dialog('작업 트리 삭제');
    await expect(blocked.getByRole('alert')).toContainText('커밋하지 않은 변경이 1개');
    await expect(blocked.getByRole('button', { name: '삭제', exact: true })).toBeDisabled();
    await blocked.getByRole('button', { name: '취소', exact: true }).click();
    shell(`rm ${path}/loose.txt`);
    await refresh();
    await row.click({ button: 'right' });
    await menu('작업 트리 삭제…');
    const ask = dialog('작업 트리 삭제');
    await ask.getByRole('checkbox', { name: /aw6-wt 브랜치도 삭제/ }).check();
    await ask.getByRole('button', { name: '삭제', exact: true }).click();
    await expect.poll(() => git('worktree list --porcelain')).not.toContain(path);
    await expect.poll(() => git('branch --list aw6-wt')).toBe('');
    await expect(group).toHaveCount(0);
    console.log('PASS native worktree delete refused with changes, then removed with its branch');
  } finally {
    shell(`rm -rf ${path}; git -C ${work} worktree prune`);
  }
}

/** GE.11: the badge on the prompt line, against what the app shows of the cursor's own line. */
async function verifyPromptBranch({ page, pane, command, status, shell, repo, setStage }) {
  const badge = pane().locator('.prompt-branch');
  const textarea = pane().locator('.xterm-helper-textarea');
  await expect(badge).toHaveText('⎇ main ●3', { timeout: 15000 });
  const onCursorRow = async () => {
    const [mark, cursor, screen] = await Promise.all([
      badge.boundingBox(),
      pane().locator('.xterm-rows .xterm-cursor').first().boundingBox(),
      pane().locator('.xterm-screen').boundingBox(),
    ]);
    assert(mark && cursor && screen, 'badge, cursor and screen all have a place');
    assert(Math.abs(mark.y - cursor.y) < 3, `badge at ${mark.y}, cursor line at ${cursor.y}`);
    assert(
      Math.abs(mark.x + mark.width - (screen.x + screen.width)) < 3,
      'badge ends at the right',
    );
  };
  await onCursorRow();

  // The first prompt after a checkout already names the branch. The last query was a moment ago,
  // so the 5 second prompt interval would still hold the status bar back without the branch event.
  await command('git checkout -q -b ge11-native');
  await expect(badge).toContainText('⎇ ge11-native', { timeout: 2000 });
  await expect(status).toContainText('ge11-native', { timeout: 3000 });
  await onCursorRow();
  console.log('PASS native first prompt after checkout names the branch, status bar follows');

  await command('git checkout -q --detach');
  await expect(badge).toContainText(/⎇ @[0-9a-f]{7}/, { timeout: 2000 });
  await command('git checkout -q main');
  await expect(badge).toContainText('⎇ main', { timeout: 2000 });

  // While a command runs and on the alternate screen there is no prompt to mark.
  await textarea.pressSequentially('sleep 2');
  await textarea.press('Enter');
  await expect(badge).toHaveCount(0, { timeout: 1000 });
  await expect(badge).toHaveCount(1, { timeout: 5000 });
  await textarea.pressSequentially('less a.txt');
  await textarea.press('Enter');
  await expect(badge).toHaveCount(0, { timeout: 2000 });
  await textarea.press('q');
  await expect(badge).toHaveCount(1, { timeout: 5000 });
  console.log('PASS native badge hidden while a command runs and in a full-screen program');

  setStage('GE.11 prompt theme with its own branch');
  // A prompt theme that already shows the branch needs no second copy.
  await command("OLD_PS1=$PS1; PS1='(main) \\$ '");
  await expect(badge).toHaveCount(0, { timeout: 2000 });
  await command('PS1=$OLD_PS1');
  await expect(badge).toHaveCount(1, { timeout: 2000 });

  setStage('GE.11 long input line');
  // A long line leaves no room, and the badge comes back when it is gone. This run keeps echo off
  // elsewhere, and without echo the typed text never reaches the screen.
  await command('stty echo');
  await textarea.pressSequentially('x'.repeat(240));
  await expect(badge).toHaveCount(0, { timeout: 2000 });
  await textarea.press('Control+U');
  await expect(badge).toHaveCount(1, { timeout: 2000 });
  await command('stty -echo');

  setStage('GE.11 setting and leaving the repository');

  // The text is drawn over the terminal, so reading the screen does not see it.
  const screenText = await pane().locator('.xterm-accessibility-tree').innerText();
  assert(!screenText.includes('⎇'), 'the badge reached the terminal text');

  // The setting's value, as GE.10 will save it. Other panes read it on this event.
  await page.evaluate(() => {
    const key = 'dachsterm.terminalPreferences';
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...saved, promptBranch: 'off' }));
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  await expect(badge).toHaveCount(0, { timeout: 2000 });
  await page.evaluate(() => {
    const key = 'dachsterm.terminalPreferences';
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    delete saved.promptBranch;
    localStorage.setItem(key, JSON.stringify(saved));
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  await expect(badge).toHaveCount(1, { timeout: 2000 });

  await command('cd /tmp');
  await expect(badge).toHaveCount(0, { timeout: 2000 });
  await command(`cd ${repo}`);
  await expect(badge).toContainText('⎇ main', { timeout: 2000 });
  // The shell's own git commands above run the repository's fsmonitor program. Only the app must
  // not, which the next stage checks from this trace.
  shell(`git -C ${repo} branch -q -D ge11-native; rm -f ${repo}-fsmonitor.ran`);
  console.log('PASS native badge follows PS1, line length, the setting and leaving the repository');
}

/**
 * Starting an agent (DX.7) in the real app. A stand-in CLI records where and with which arguments
 * it started, so a second run would show. A real CLI agent is checked by hand.
 */
export async function verifyAgentLaunch({
  page,
  pane,
  invoke,
  docker,
  probe,
  command,
  output,
  screenshots,
  setStage,
}) {
  const container = probe('CONTAINER');
  const shell = (script) => docker(['exec', '-u', 'probe', container, 'sh', '-c', script]).trim();
  const session = 'dx7-native';
  const folder = '/tmp/dx7 native 한글';
  const plain = '/tmp/dx7-plain';
  const agent = '/tmp/dx7-agent';
  const log = '/tmp/dx7-agent.log';
  const script = `#!/bin/sh\nprintf '%s|%s\n' "$PWD" "$*" >> ${log}\nprintf 'AGENT_%s\n' READY\nexec cat\n`;
  const runs = () => shell(`cat ${log} 2>/dev/null || true`);
  const connectionId = () => pane().getAttribute('data-connection-id');
  /** A new tab or a reconnect has a new connection ID; before it, pane() is still the old one. */
  async function linked(previous) {
    await expect.poll(connectionId, { timeout: 15000 }).not.toBe(previous);
    await expect(pane().locator('.connection-message')).toContainText('연결됨', { timeout: 15000 });
  }
  const agentDialog = () => page.getByRole('dialog', { name: '에이전트 시작', exact: true });
  const reset = () =>
    shell(
      `tmux kill-session -t =${session} 2>/dev/null; rm -rf "${folder}" ${plain} ${agent} ${log}`,
    );
  reset();
  shell(
    `mkdir -p "${folder}" ${plain} && echo ${Buffer.from(script).toString('base64')} | ` +
      `base64 -d > ${agent} && chmod +x ${agent}`,
  );
  try {
    setStage('DX.7 presets in settings');
    const settings = await openSettings(page, '에이전트');
    await settings.getByRole('textbox', { name: '프리셋 1 명령' }).fill(agent);
    await settings
      .getByRole('textbox', { name: '프리셋 4 명령' })
      .fill(`${agent} --worktree {name}`);
    await settings.getByRole('button', { name: '대화상자 닫기' }).click();
    console.log('PASS native agent presets edited in the settings window');

    setStage('DX.7 tmux start from the connection menu');
    await chooseSectionMenu(page, '새 연결…');
    const form = page.getByRole('dialog');
    await form.getByLabel('이름', { exact: true }).fill('에이전트 tmux');
    await form.getByLabel('호스트', { exact: true }).fill('127.0.0.1');
    await form.getByLabel('포트', { exact: true }).fill(probe('PORT'));
    await form.getByLabel('사용자', { exact: true }).fill('probe');
    await form.getByLabel('비밀번호', { exact: true }).fill(probe('PASSWORD'));
    await form.getByLabel('인증정보 보관', { exact: true }).selectOption('replace');
    await form.locator('summary', { hasText: '고급 옵션' }).click();
    await form.getByLabel('tmux 세션 이름').fill(session);
    await form.getByRole('button', { name: '저장', exact: true }).click();
    const card = page.locator('.profile-card').filter({ hasText: '에이전트 tmux' });
    await chooseProfileMenu(page, card, '에이전트 시작…');
    let dialog = agentDialog();
    await dialog.getByRole('textbox', { name: '폴더' }).fill(folder);
    await dialog.getByLabel('프리셋').selectOption({ label: '새 worktree' });
    await dialog.getByRole('textbox', { name: '이름' }).fill('feat-1');
    await expect(dialog.getByLabel('실행할 명령')).toHaveText(`${agent} --worktree feat-1`);
    let previous = await connectionId();
    await dialog.getByRole('button', { name: '시작', exact: true }).click();
    await linked(previous);
    await output('AGENT_READY');
    await expect.poll(runs).toBe(`${folder}|--worktree feat-1`);
    const paneCommand = () =>
      shell(`tmux display-message -p -t =${session}: '#{pane_current_command}'`);
    expect(paneCommand()).toBe('cat');
    console.log('PASS native worktree preset starts once inside a new tmux session and folder');

    setStage('DX.7 reconnect only attaches');
    const tmuxTab = page.locator('.session-tab').filter({ hasText: '에이전트 tmux' });
    await chooseTabMenu(page, '연결 종료');
    previous = await connectionId();
    await pane().getByRole('button', { name: '재접속', exact: true }).click();
    await linked(previous);
    await output('AGENT_READY');
    await sleep(2000);
    expect(runs()).toBe(`${folder}|--worktree feat-1`);
    expect(paneCommand()).toBe('cat');
    expect(shell(`tmux list-sessions -F '#{session_name}'`).split('\n')).toEqual([session]);
    // A second start for a session that exists attaches and types nothing. A new SSH tab has
    // switched the sidebar to its files, so the connection list comes back first.
    await showSidebarView(page, '연결');
    await chooseProfileMenu(page, card, '에이전트 시작…');
    dialog = agentDialog();
    await expect(dialog).toContainText('이미 있으면 붙기만');
    previous = await connectionId();
    await dialog.getByRole('button', { name: '시작', exact: true }).click();
    await expect(tmuxTab).toHaveCount(2);
    await linked(previous);
    await sleep(2000);
    expect(runs()).toBe(`${folder}|--worktree feat-1`);
    await page.screenshot({ path: path.join(screenshots, 'agent-launch-tmux.png') });
    for (let i = 0; i < 2; i++)
      await page
        .getByRole('button', { name: '에이전트 tmux 탭 닫기', exact: true })
        .first()
        .click();
    await expect(tmuxTab).toHaveCount(0);
    console.log('PASS native reconnect and a second start only attach, the command never reruns');

    setStage('DX.7 plain shell start from the file tree');
    await page
      .getByRole('tab', { name: /^OpenSSH 테스트/ })
      .first()
      .click();
    await command('cd /tmp');
    await showSidebarView(page, '파일');
    const row = page
      .locator('#file-sidebar .file-tree-row')
      .filter({ hasText: /^dx7-plain/ })
      .locator('.file-row');
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^에이전트 시작…/ }).click();
    dialog = agentDialog();
    await expect(dialog).toContainText(plain);
    await expect(dialog.getByLabel('입력할 줄')).toHaveText(`cd ${plain} && ${agent}`);
    previous = await connectionId();
    await dialog.getByRole('button', { name: '시작', exact: true }).click();
    await linked(previous);
    await output('AGENT_READY');
    await expect.poll(runs).toBe(`${folder}|--worktree feat-1\n${plain}|`);
    await chooseTabMenu(page, '연결 종료');
    previous = await connectionId();
    await pane().getByRole('button', { name: '재접속', exact: true }).click();
    await linked(previous);
    await sleep(3000);
    expect(runs()).toBe(`${folder}|--worktree feat-1\n${plain}|`);
    await chooseTabMenu(page, '탭 닫기');
    console.log(
      'PASS native file tree start types the line once at the prompt, reconnect does not',
    );
  } finally {
    reset();
    const profile = (await invoke('sessions')).profiles.find((p) => p.name === '에이전트 tmux');
    if (profile) await invoke('delete_session', { id: profile.id });
    await page
      .getByRole('tab', { name: /^OpenSSH 테스트/ })
      .first()
      .click();
    await showSidebarView(page, '연결');
  }
}

/**
 * The status bar counts tabs that report a program state, the shortcut goes to the next waiting
 * tab, and an independent window's tab is listed, focused from its row, and dropped on close.
 */
async function verifyAgentList({ page, pane, command, connectNewTab, invoke, setStage }) {
  setStage('DX.8 agent list');
  const board = page.locator('.status-bar .agent-board-toggle');
  const list = page.getByRole('region', { name: '에이전트 현황' });
  // printf turns \033 into ESC, so the shell sends OSC 7501 ... ESC \ and then keeps running.
  const report = (state) => `printf '\\033]7501;state=${state}:id=dx8\\033\\\\'; sleep 600`;
  await expect(board).toHaveCount(0);
  const first = await pane().getAttribute('data-connection-id');
  await command(report('blocked:kind=question'));
  await expect(board).toHaveText('입력 대기 1');
  await connectNewTab('OpenSSH 테스트');
  const second = await pane().getAttribute('data-connection-id');
  await page.keyboard.press('Control+Shift+Period');
  await expect.poll(() => pane().getAttribute('data-connection-id')).toBe(first);
  await board.click();
  await expect(list.getByRole('button')).toHaveCount(1);
  await expect(list.getByRole('button')).toContainText('입력 대기');
  await expect(list.getByRole('button')).toHaveAttribute('title', /입력 대기 · 답변 필요/);
  await page.keyboard.press('Escape');
  console.log('PASS native agent count in the status bar and the next-waiting-tab shortcut');

  setStage('DX.8 independent window');
  await page.locator(`.tab-strip [data-tab-key]`).last().getByRole('tab').click();
  await expect.poll(() => pane().getAttribute('data-connection-id')).toBe(second);
  await chooseTabMenu(page, '새 창으로 분리');
  let detached;
  await expect
    .poll(() => {
      detached = page
        .context()
        .browser()
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().includes(`detached=${second}`));
      return Boolean(detached);
    })
    .toBe(true);
  const detachedPane = detached.locator('.detached-grid > .terminal-pane');
  await expect(detachedPane.locator('.connection-message')).toContainText('연결됨', {
    timeout: 15000,
  });
  await command(report('working'), detachedPane);
  await expect(board).toHaveText('입력 대기 1 · 작업 중 1');
  const label = `terminal-${second}`;
  const focused = () =>
    detached.evaluate(
      (label) => window.__TAURI_INTERNALS__.invoke('plugin:window|is_focused', { label }),
      label,
    );
  // A Mac test window never takes the focus from the person's own work.
  if (!mac) {
    await invoke('plugin:window|set_focus', { label: 'main' });
    await expect.poll(focused).toBe(false);
  }
  await board.click();
  const row = list.getByRole('button', { name: /독립 창/ });
  await expect(row).toContainText('작업 중');
  if (mac) await page.keyboard.press('Escape');
  else {
    await row.click();
    await expect.poll(focused).toBe(true);
  }
  const closed = detached.waitForEvent('close');
  await closeWindow(detached).catch(() => {
    // The page may go away before the click reports back.
  });
  await closed;
  await expect(board).toHaveText('입력 대기 1');
  await pane().locator('.xterm-helper-textarea').press('Control+c');
  await expect(board).toHaveCount(0);
  console.log('PASS native independent window listed, focused from its row, dropped on close');
}
