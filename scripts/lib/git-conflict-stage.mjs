// GV.6 and GV.8 in the real app: a merge that stops for a conflict, a block chosen in the file
// tab, the file marked resolved and the merge continued, read back with the server's own git.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { showSidebarView } from '../native-workspace.mjs';

export async function verifyMergeConflict({ page, command, shell, setStage }) {
  const work = '/tmp/dachsterm-git-conflict';
  const git = (args) => shell(`git -C ${work} ${args}`);
  const view = page.locator('#git-sidebar');
  const menu = (name) => page.getByRole('menuitem', { name, exact: true }).click();
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const line = view.getByRole('group', { name: '진행 중인 Git 작업' });
  const conflicts = view.getByRole('region', { name: '충돌', exact: true }).locator('.git-row');
  shell(
    `rm -rf ${work}; mkdir -p ${work} && cd ${work} && git init -q && git checkout -q -b main && ` +
      `git config user.email p@example.invalid && git config user.name p && ` +
      `printf 'top\\nsame\\nend\\n' > c.txt && git add c.txt && git commit -qm base && ` +
      `git checkout -q -b gv6-side && printf 'top\\nside\\nend\\n' > c.txt && git commit -qam side && ` +
      `git checkout -q main && printf 'top\\nmain\\nend\\n' > c.txt && git commit -qam main`,
  );
  try {
    setStage('GV.6 merge stops for a conflict');
    await command(`cd ${work}`);
    await showSidebarView(page, 'Git');
    await expect(view.locator('.git-view-branch')).toContainText('main', { timeout: 15000 });
    // The graph shows the current branch and its upstream until every branch is asked for, and a
    // pill may show only its icon: its title names the branch.
    await view.getByRole('button', { name: '표시 범위 자동' }).click();
    await view.locator('.git-graph-ref[data-kind="branch"][title$=" gv6-side"]').click({
      button: 'right',
    });
    await menu('현재 브랜치(main)에 병합…');
    await dialog('현재 브랜치에 병합').getByRole('button', { name: '병합', exact: true }).click();
    await expect(view.locator('.git-view-error')).toContainText('충돌로 멈췄습니다');
    await expect(line).toContainText('병합 진행 중 · gv6-side → main · 충돌 1개');
    await expect(line.getByRole('button', { name: '계속' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    assert.equal(git('rev-parse -q --verify MERGE_HEAD').length, 40);
    console.log('PASS native merge stops for a conflict and shows the in-progress line');

    setStage('GV.8 choose a block in the file tab');
    await conflicts.filter({ hasText: 'c.txt' }).click();
    const bar = page.locator('.editor-line-bar').first();
    await expect(bar.getByRole('button')).toHaveText([
      '현재 것 (main)',
      '들어오는 것 (gv6-side)',
      '둘 다',
      '비교',
    ]);
    await bar.getByRole('button', { name: '들어오는 것 (gv6-side)' }).click();
    await expect(page.locator('.editor-line-bar')).toHaveCount(0);
    await page.keyboard.press('Control+s');
    await expect.poll(() => shell(`cat ${work}/c.txt`)).toBe('top\nside\nend');
    console.log('PASS native conflict block replaced by the incoming side and saved');

    setStage('GV.8 mark resolved and continue');
    await conflicts.filter({ hasText: 'c.txt' }).click({ button: 'right' });
    await menu('해결됨으로 스테이지');
    await expect(conflicts).toHaveCount(0, { timeout: 15000 });
    await view.getByRole('textbox', { name: '커밋 메시지' }).fill('gv6 병합');
    await line.getByRole('button', { name: '계속' }).click();
    await expect(line).toHaveCount(0, { timeout: 15000 });
    assert.equal(git('log -1 --format=%s'), 'gv6 병합');
    assert.equal(git('rev-list --parents -n 1 HEAD').split(' ').length, 3);
    assert.equal(git('status --porcelain'), '');
    console.log('PASS native resolved file staged and the merge continued into a merge commit');
  } finally {
    // The steps after this one look for the terminal where they left it.
    await page
      .getByRole('button', { name: 'c.txt 탭 닫기' })
      .click()
      .catch(() => {});
    shell(`rm -rf ${work}`);
    await view
      .getByRole('button', { name: '표시 범위 모두' })
      .click()
      .catch(() => {});
    await command('cd /tmp').catch(() => {});
    await showSidebarView(page, '연결').catch(() => {});
  }
}
