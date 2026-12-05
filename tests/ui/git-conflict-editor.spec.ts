import { expect, test, type Page } from '@playwright/test';
import type { FileRead } from '../../src/features/editor/fileRead';
import type { GitFileDiff } from '../../src/features/editor/gitFileDiff';
import type {} from './fixtures/file-tab';

// The buttons above each conflict block of a file tab (GV.8), on the real file tab and editor.

const conflicted = [
  'top',
  '<<<<<<< HEAD',
  'mine',
  '=======',
  'theirs',
  '>>>>>>> feat',
  'middle',
  '<<<<<<< HEAD',
  'second mine',
  '||||||| base',
  'second base',
  '=======',
  'second theirs',
  '>>>>>>> feat',
  'end',
  '',
].join('\r\n');

const text = (value: string): FileRead => ({
  size: value.length,
  modified: 1_700_000_000,
  kind: 'text',
  text: value,
  encoding: 'utf-8',
  lossy: false,
  large: false,
  hash: 'h'.repeat(64),
});

const sides: GitFileDiff = {
  original: { kind: 'text', text: 'mine\n', encoding: 'utf-8', lossy: false, hash: 'o' },
  modified: { kind: 'text', text: 'theirs\n', encoding: 'utf-8', lossy: false, hash: 't' },
};

async function open(page: Page, known = true) {
  await page.addInitScript((value) => (window.__fileTab = value as typeof window.__fileTab), {
    files: { '/srv/app/a.txt': text(conflicted) },
    status: 'connected',
    calls: [],
    opened: [],
    writes: [],
    answers: [],
    diffs: { 'stages:a.txt': sides },
    diffCalls: [],
    conflictRepos: known
      ? [
          {
            source: { kind: 'ssh', connectionId: 'c1' },
            root: '/srv/app',
            progress: {
              operation: 'merge',
              ours: 'main',
              theirs: 'feat',
              branch: null,
              step: null,
            },
          },
        ]
      : [],
  } satisfies Window['__fileTab']);
  await page.goto('/tests/ui/fixtures/file-tab.html');
  await page.locator('[data-file-name="srv/app/a.txt"]').click();
  await expect(lines(page)).toContainText('mine');
}

const lines = (page: Page) => page.locator('.editor-host .view-lines').first();
const bars = (page: Page) => page.locator('.editor-line-bar');
const choice = (page: Page, block: number, name: string) =>
  bars(page).nth(block).getByRole('button', { name, exact: true });
const markers = async (page: Page) =>
  (await lines(page).innerText()).split('\n').filter((line) => /^(<{7}|>{7})/.test(line)).length;

test('each block has its own choices, named for the branches, and a choice is one undo', async ({
  page,
}) => {
  await open(page);
  await expect(bars(page)).toHaveCount(2);
  await expect(bars(page).first().getByRole('button')).toHaveText([
    '현재 것 (main)',
    '들어오는 것 (feat)',
    '둘 다',
    '비교',
  ]);

  await choice(page, 0, '들어오는 것 (feat)').click();
  await expect(bars(page)).toHaveCount(1);
  expect(await markers(page)).toBe(2);
  await expect(lines(page)).toContainText('toptheirsmiddle');
  // The focus stays in the text, so the undo key works at once.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(bars(page)).toHaveCount(2);
  expect(await markers(page)).toBe(4);

  // Both keeps current then incoming, and never the diff3 base.
  await choice(page, 1, '둘 다').click();
  await expect(bars(page)).toHaveCount(1);
  await choice(page, 0, '현재 것 (main)').click();
  await expect(bars(page)).toHaveCount(0);

  // Nothing is saved until the user saves, and the file's own line endings are kept.
  expect(await page.evaluate(() => window.__fileTab.writes.length)).toBe(0);
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__fileTab.writes.length)).toBe(1);
  const saved = await page.evaluate(() => window.__fileTab.writes[0]!.content);
  expect(saved).toBe(
    ['top', 'mine', 'middle', 'second mine', 'second theirs', 'end', ''].join('\r\n'),
  );
});

test('without a known repository the markers name the sides, and compare is not offered', async ({
  page,
}) => {
  await open(page, false);
  await expect(bars(page).first().getByRole('button')).toHaveText([
    '현재 것 (HEAD)',
    '들어오는 것 (feat)',
    '둘 다',
  ]);
});

test('compare opens current against incoming in a diff tab', async ({ page }) => {
  await open(page);
  await choice(page, 0, '비교').click();
  await expect(page.getByRole('tab', { name: 'a.txt (현재 ↔ 들어오는)' })).toBeVisible();
  const call = await page.evaluate(() => window.__fileTab.diffCalls![0]);
  expect(call).toMatchObject({ folder: '/srv/app', path: 'a.txt', compare: { kind: 'stages' } });
});

test('Korean composed inside a block is not disturbed by the buttons', async ({ page }) => {
  await open(page);
  await lines(page).getByText('second theirs', { exact: true }).click();
  await page.keyboard.press('End');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '한' });
  await cdp.send('Input.imeSetComposition', { text: 'ㄱ', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '글', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '글' });
  await expect(lines(page)).toContainText('second theirs한글');
  await expect(bars(page)).toHaveCount(2);

  // The block's choice carries what was typed.
  await choice(page, 1, '들어오는 것 (feat)').click();
  await expect(bars(page)).toHaveCount(1);
  await expect(lines(page)).toContainText('second theirs한글');
  await expect(lines(page)).not.toContainText('second mine');
});
