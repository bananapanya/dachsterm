import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/server-scope';

const fixture = (focus: string, width = 320) =>
  `/tests/ui/fixtures/server-scope.html?focus=${focus}&width=${width}`;
const palette = (page: Page) => page.getByRole('dialog', { name: '명령 팔레트' });
const search = (page: Page) => palette(page).getByRole('combobox', { name: '명령 팔레트 검색' });
const openPalette = async (page: Page) => {
  await page.getByRole('button', { name: '팔레트' }).click();
  await expect(search(page)).toBeFocused();
};
const groups = (page: Page) => palette(page).getByRole('group');
const calls = (page: Page) => page.evaluate(() => window.__serverScope.calls);
const server = [
  '파일 보기',
  '파일 이름으로 찾기…',
  '채팅으로 열기…',
  '변경 검토',
  '서버 포트 열기…',
  '포트 개통 확인…',
  '쿠버네티스 화면 열기',
];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('dachsterm.palette.recent'));
});

for (const focus of ['ssh', 'file', 'chat']) {
  test(`the palette leads with the server of a focused ${focus} tab`, async ({ page }) => {
    await page.goto(fixture(focus));
    await openPalette(page);
    const first = groups(page).first();
    await expect(first).toHaveAccessibleName('이 서버 · prod-web');
    await expect(first.locator('.palette-title')).toHaveText(server);
    await expect(first.getByRole('option', { disabled: true })).toHaveCount(0);
  });
}

for (const focus of ['local', 'pod', 'ftp']) {
  test(`a focused ${focus} tab has no server heading`, async ({ page }) => {
    await page.goto(fixture(focus));
    await openPalette(page);
    await expect(palette(page).getByRole('group', { name: /^이 서버/ })).toHaveCount(0);
    await expect(groups(page).first()).not.toHaveAccessibleName(/서버/);
  });
}

test('a dropped connection says why, and Enter leaves the item alone', async ({ page }) => {
  await page.goto(fixture('closed'));
  await openPalette(page);
  await search(page).fill('서버 포트');
  const option = palette(page).getByRole('option', { name: /^서버 포트 열기…/ });
  await expect(option).toHaveAttribute('aria-disabled', 'true');
  await expect(option).toContainText('연결이 끊겼습니다. 다시 연결한 뒤 실행하세요.');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeVisible();
  expect(await calls(page)).toEqual([]);
});

test('the items open screens and hand values over, running nothing', async ({ page }) => {
  await page.goto(fixture('ssh'));
  await openPalette(page);
  await search(page).fill('prod 포트 개통');
  await expect(palette(page).getByRole('option').first()).toHaveText('포트 개통 확인…');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__serverScope.handoffs)).toEqual([
    { kind: 'portOpenCheck', host: 'web.example', profileId: null },
  ]);
  for (const title of ['서버 포트 열기…', '파일 이름으로 찾기…', '채팅으로 열기…']) {
    await openPalette(page);
    await search(page).fill(title);
    await palette(page)
      .getByRole('group', { name: '이 서버 · prod-web' })
      .getByRole('option', { name: title })
      .click();
  }
  expect(await calls(page)).toEqual(['forwardPort:t1', 'search:/srv', 'chat:web:/srv/app']);

  // The server items stay in their heading after a pick; the pick is not repeated under 최근.
  await openPalette(page);
  await expect(groups(page).first().locator('.palette-title')).toHaveText(server);
  await expect(palette(page).getByRole('group', { name: '최근' })).toHaveCount(0);
});

test('the tree marks only sessions with something open, and each mark goes there', async ({
  page,
}) => {
  await page.goto(fixture('ssh'));
  const tree = page.locator('.conn-tree');
  // Nothing is open for this session: its row is exactly as before.
  const idle = tree.locator('article', { hasText: 'idle-box' });
  await expect(idle).toHaveClass('profile-card');
  await expect(idle.locator('.session-open')).toHaveCount(0);

  const tabsOfWeb = page.getByRole('button', { name: 'prod-web 열린 탭 2개, 다음 탭으로 이동' });
  const chat = page.getByRole('button', { name: 'prod-web 열린 채팅 1개, 다음 채팅으로 이동' });
  const tunnel = page.getByRole('button', { name: 'prod-web 실행 중인 터널 1개, 터널 보기' });
  await expect(tabsOfWeb).toHaveText('2');
  await expect(chat).toHaveText('1');
  await expect(tunnel).toHaveText('1');
  // The other server's port forwarding is not a tunnel here, and an FTP session counts its tab.
  await expect(page.getByRole('button', { name: /^prod-db (열린|실행)/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^file-share 열린 탭 1개/ })).toBeVisible();

  const focused = page.getByRole('status', { name: '포커스된 탭' });
  await tabsOfWeb.click();
  await expect(focused).toHaveText('session:t1');
  await tabsOfWeb.click();
  await expect(focused).toHaveText('session:t2');
  await tabsOfWeb.click();
  await expect(focused).toHaveText('session:t1');
  await chat.click();
  await expect(focused).toHaveText('chat:a');
  await tunnel.click();
  await expect(focused).toHaveText('session:t1');
  // The tunnel window opens on the focused terminal, which is now the tunnel's.
  expect(await calls(page)).toEqual(['tunnels']);

  // From the keyboard: the row first, then its marks.
  await tree.locator('.profile-target', { hasText: 'prod-web' }).focus();
  await page.keyboard.press('Tab');
  await expect(tabsOfWeb).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('session:t2');
});

test('a narrow sidebar keeps the full address above multiple open marks', async ({ page }) => {
  await page.goto(fixture('ssh', 200));
  const row = page.locator('.conn-tree article', { hasText: 'prod-web' });
  const marks = row.locator('.session-open');
  await expect(marks).toBeVisible();
  const rowBox = (await row.boundingBox())!;
  const marksBox = (await marks.boundingBox())!;
  const address = row.locator('.row-detail');
  await expect(address).toHaveText('deploy@web.example:22');
  expect(await address.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const addressBox = (await address.boundingBox())!;
  expect(marksBox.y).toBeGreaterThanOrEqual(addressBox.y + addressBox.height);
  expect(marksBox.x + marksBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
  for (const mark of await row.locator('.session-open-mark').all()) {
    const box = (await mark.boundingBox())!;
    expect(await mark.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(box.height).toBeLessThan(rowBox.height + 0.5);
  }
  await page.screenshot({ path: 'test-results/server-scope-narrow.png' });
});
