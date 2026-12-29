import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/folder-actions';
import { windowsUserAgent } from './helpers';

const here = '여기서 터미널 열기';
const insert = '터미널에 경로 넣기';
const editor = '외부 편집기로 폴더 열기';
const chat = '여기서 채팅 열기';
const agent = '에이전트 시작…';

const open = (page: Page, query: string) =>
  page.goto(`/tests/ui/fixtures/folder-actions.html?${query}`);
const row = (page: Page, name: string) => page.locator(`.file-row[data-file-name="${name}"]`);
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const record = (page: Page) => page.evaluate(() => window.__folderActions);

/** The labels of the open menu that the app adds for a folder. */
async function added(page: Page) {
  const labels = await page.getByRole('menu').getByRole('menuitem').allTextContents();
  return labels.filter((label) => [here, insert, editor, chat, agent].includes(label));
}
async function folderMenu(page: Page, name = 'project') {
  await row(page, name).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: '파일 작업' })).toBeVisible();
}

test('a folder of a local shell opens a terminal, takes its path and opens the editor', async ({
  page,
}) => {
  await open(page, 'tab=local');
  await folderMenu(page);
  expect(await added(page)).toEqual([here, insert, editor, chat]);
  await item(page, here).click();
  await folderMenu(page, 'my dir');
  await item(page, insert).click();
  await folderMenu(page);
  await item(page, editor).click();
  await expect.poll(async () => (await record(page)).edited).toHaveLength(1);
  const result = await record(page);
  expect(result.opened).toEqual([['tab-1', { folder: '/home/u/project' }]]);
  // Quoted for the shell, a space after it and no Enter.
  expect(result.pasted).toEqual(["'/home/u/my dir' "]);
  expect(result.shown).toEqual(['tab-1']);
  expect(result.edited[0]).toMatchObject({
    targetId: 'default-shell',
    path: '/home/u/project',
    program: 'code',
    args: [],
  });

  // A file gets none of them.
  await row(page, 'notes.txt').click({ button: 'right' });
  await expect(page.getByRole('menu', { name: '파일 작업' })).toBeVisible();
  expect(await added(page)).toEqual([]);
});

test("with no tab open, this PC's files show and a folder opens a terminal or an agent", async ({
  page,
}) => {
  await open(page, 'tab=none');
  const files = page.getByRole('complementary', { name: '로컬 파일 탐색' });
  const address = files.getByLabel('로컬 경로', { exact: true });
  await expect(files.locator('.file-header-name')).toHaveText('이 PC');
  await expect(address).toHaveAttribute('data-path', '/home/u');
  // No terminal to follow or to type a path into.
  await expect(files.getByText('터미널 경로 따라가기')).toHaveCount(0);
  await folderMenu(page);
  expect(await added(page)).toEqual([here, chat]);
  await expect(item(page, '여기서 Claude Code 열기…')).toBeVisible();
  await item(page, here).click();
  await folderMenu(page);
  await item(page, '여기서 Codex 열기…').click();
  const result = await record(page);
  expect(result.opened).toEqual([['default-shell', { folder: '/home/u/project' }]]);
  expect(result.agents).toEqual(['codex pc /home/u/project']);
  // A chat needs no tab on this PC, and any folder can be kept as a favorite.
  await folderMenu(page);
  await item(page, chat).click();
  await folderMenu(page);
  await item(page, '즐겨찾기에 추가…').click();
  expect(await record(page)).toMatchObject({
    chats: ['/home/u/project'],
    favorites: ['pc /home/u/project'],
  });

  // The drive button goes to another top without typing its path.
  await files.getByRole('button', { name: '드라이브 이동' }).click();
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['/', 'USB']);
  await item(page, 'USB').click();
  await expect(address).toHaveAttribute('data-path', '/Volumes/USB');
  await expect(row(page, 'photos')).toBeVisible();
});

test('a tab of this PC offers Claude Code and Codex after the terminal item', async ({ page }) => {
  await open(page, 'tab=local');
  await folderMenu(page);
  const labels = await page.getByRole('menu').getByRole('menuitem').allTextContents();
  expect(labels.slice(labels.indexOf(here), labels.indexOf(here) + 3)).toEqual([
    here,
    '여기서 Claude Code 열기…',
    '여기서 Codex 열기…',
  ]);
  await item(page, '여기서 Claude Code 열기…').click();
  expect((await record(page)).agents).toEqual(['claude tab-1 /home/u/project']);
});

test('the editor item needs the chosen editor to be one that opens folders', async ({ page }) => {
  await open(page, 'tab=local&editors=none');
  await folderMenu(page);
  expect(await added(page)).toEqual([here, insert, chat]);

  // Installed, but the user chose an editor that only opens files.
  await page.evaluate(() => localStorage.setItem('dachsterm.editor', 'textedit'));
  await open(page, 'tab=local');
  await folderMenu(page);
  expect(await added(page)).toEqual([here, insert, chat]);
  await page.evaluate(() => localStorage.removeItem('dachsterm.editor'));
});

test('the empty part of the list and the address bar act on the folder on screen', async ({
  page,
}) => {
  await open(page, 'tab=local');
  await expect(row(page, 'project')).toBeVisible();
  const list = page.locator('.file-list');
  const box = (await list.boundingBox())!;
  await list.click({ button: 'right', position: { x: 40, y: box.height - 12 } });
  const menu = page.getByRole('menu', { name: '현재 폴더' });
  await expect(menu).toBeVisible();
  expect(await added(page)).toEqual([here, insert, editor, chat]);
  // Nothing above the first item, so it draws no line there.
  await expect(menu.locator('> :first-child')).toHaveRole('menuitem');
  await item(page, here).click();

  await page.getByRole('navigation', { name: '로컬 경로' }).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: '주소줄' })).toBeVisible();
  expect(await added(page)).toEqual([here, insert, editor, chat]);
  await item(page, insert).click();
  const result = await record(page);
  expect(result.opened).toEqual([['tab-1', { folder: '/home/u' }]]);
  expect(result.pasted).toEqual(['/home/u ']);
});

test('WSL gets the terminal items only', async ({ page }) => {
  await open(page, 'tab=wsl');
  await folderMenu(page);
  expect(await added(page)).toEqual([here, insert]);
  await item(page, here).click();
  expect((await record(page)).opened).toEqual([['tab-1', { folder: '/home/u/project' }]]);
});

test('an SSH folder opens a new tab there and takes no editor', async ({ page }) => {
  await open(page, 'tab=ssh');
  await folderMenu(page);
  expect(await added(page)).toEqual([here, insert, chat, agent]);
  await item(page, here).click();
  await folderMenu(page, 'my dir');
  await item(page, insert).click();
  const result = await record(page);
  expect(result.opened).toEqual([['tab-1', { folder: '/home/u/project' }]]);
  expect(result.pasted).toEqual(["'/home/u/my dir' "]);
  // The palette's folder actions read where the file view is from the tab.
  expect(result.location).toBe('/home/u');
});

test('renaming keeps the original file when the terminal changes directory during confirmation', async ({
  page,
}) => {
  await open(page, 'tab=ssh&follow');
  await row(page, 'notes.txt').click();
  await page.keyboard.press('F2');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox').fill('next.txt');
  await page.evaluate(() => window.__followRemoteDirectory('/home/u/project'));
  const bar = page.locator('.files [data-path]').first();
  await expect(bar).toHaveAttribute('data-path', '/home/u/project');
  await dialog.getByRole('button', { name: '바꾸기', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await record(page)).changes).toEqual([
    {
      id: 'connection-1',
      operation: 'rename',
      path: '/home/u/notes.txt',
      value: '/home/u/next.txt',
    },
  ]);
  await expect(bar).toHaveAttribute('data-path', '/home/u/project');
});

test('renaming after deselecting a row acts on the remaining selection', async ({ page }) => {
  await open(page, 'tab=ftp');
  const notes = row(page, 'notes.txt');
  const project = row(page, 'project');
  await notes.click();
  await project.click({ modifiers: ['ControlOrMeta'] });
  await project.click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('F2');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox')).toHaveValue('notes.txt');
  await dialog.getByRole('textbox').fill('next.txt');
  await dialog.getByRole('button', { name: '바꾸기', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await record(page)).changes).toEqual([
    {
      id: 'connection-1',
      operation: 'rename',
      path: '/home/u/notes.txt',
      value: '/home/u/next.txt',
    },
  ]);
});

test('a tmux connection takes a path but opens no terminal in a folder', async ({ page }) => {
  await open(page, 'tab=tmux');
  await folderMenu(page);
  expect(await added(page)).toEqual([insert, chat, agent]);
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: '원격 경로' }).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: '주소줄' })).toBeVisible();
  expect(await added(page)).toEqual([insert, chat, agent]);
});

test('an FTP tab has no terminal to open or to type into', async ({ page }) => {
  await open(page, 'tab=ftp');
  await expect(page.getByText('파일 작업 탭 사용 중')).toBeVisible();
  await folderMenu(page);
  expect(await added(page)).toEqual([]);
  await page.keyboard.press('Escape');
  const list = page.locator('.file-list');
  const box = (await list.boundingBox())!;
  await list.click({ button: 'right', position: { x: 40, y: box.height - 12 } });
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('a folder of a server, a local shell or WSL can be searched, an FTP one cannot', async ({
  page,
}) => {
  const search = '이 폴더에서 찾기…';
  for (const [tab, place] of [
    ['ssh', { kind: 'ssh', connectionId: 'connection-1' }],
    ['local', { kind: 'local', targetId: 'default-shell' }],
    ['wsl', { kind: 'local', targetId: 'wsl:Ubuntu' }],
  ] as const) {
    await open(page, `tab=${tab}&search`);
    await folderMenu(page);
    await item(page, search).click();
    // The address bar offers the same for the folder on screen.
    const bar = page.getByRole('navigation', { name: tab === 'ssh' ? '원격 경로' : '로컬 경로' });
    await bar.click({ button: 'right' });
    await item(page, search).click();
    expect((await record(page)).handoffs).toEqual([
      { kind: 'fileSearch', source: place, root: '/home/u/project', mode: 'name' },
      { kind: 'fileSearch', source: place, root: '/home/u', mode: 'name' },
    ]);
  }
  // Without the search tab to receive it, as in a separate window, there is no item.
  await open(page, 'tab=ssh');
  await folderMenu(page);
  await expect(item(page, search)).toHaveCount(0);
  await open(page, 'tab=ftp&search');
  await folderMenu(page);
  await expect(item(page, search)).toHaveCount(0);
});

// A Windows PC's own shells: each reads a typed path its own way.
test.describe('on Windows', () => {
  test.use({ userAgent: windowsUserAgent });
  for (const [tab, quoted] of [
    ['pwsh', "'C:\\Users\\u\\my dir'"],
    ['cmd', '"C:\\Users\\u\\my dir"'],
  ]) {
    test(`${tab} gets a path quoted its own way, copied or typed`, async ({ page }) => {
      await open(page, `tab=${tab}`);
      await row(page, 'my dir').dblclick();
      const crumbs = page.getByRole('navigation', { name: '로컬 경로' });
      await expect(crumbs).toHaveAttribute('data-path', 'C:\\Users\\u\\my dir');
      await crumbs.click({ button: 'right' });
      await item(page, '터미널용으로 복사').click();
      await crumbs.click({ button: 'right' });
      await item(page, insert).click();
      const result = await record(page);
      expect(result.copied).toEqual([quoted]);
      expect(result.pasted).toEqual([`${quoted} `]);
    });
  }
});
