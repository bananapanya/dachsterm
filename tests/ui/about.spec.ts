import { expect, test } from '@playwright/test';

const repository = 'https://github.com/bananapanya/dachsterm';
// The shared order of the apps' About links: website, GitHub, contact, sponsor, then the license.
const links = [
  ['bananapanya.com', 'https://bananapanya.com/apps/dachsterm/'],
  ['bananapanya/dachsterm', repository],
  ['GitHub 이슈', `${repository}/issues`],
  ['GitHub Sponsors', 'https://github.com/sponsors/splatoon-git'],
  ['Apache License 2.0', `${repository}/blob/main/LICENSE`],
  ['고지 보기', `${repository}/blob/main/licenses/THIRD_PARTY_NOTICES.txt`],
];

test('settings show what the app is, its version and where to get in touch', async ({
  page,
}, info) => {
  await page.goto('/tests/ui/fixtures/dialog-audit.html?screen=settings');
  await page.getByRole('tab', { name: '정보', exact: true }).click();
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('heading', { name: '정보', exact: true })).toBeVisible();
  await expect(panel.getByText('DachsTerm', { exact: true })).toBeVisible();
  await expect(panel.getByText('서버 작업의 편안한 시작')).toBeVisible();
  await expect(panel.getByText('버전 0.5.1', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('about.png') });

  // Each link asks the desktop app to open its own address in the browser.
  await page.evaluate(() => {
    const opened: unknown[] = [];
    Object.assign(window, { opened });
    const bridge = (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> };
      }
    ).__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command !== 'url_open') return invoke(command, args);
      opened.push((args as { url: string }).url);
      return null;
    };
  });
  for (const [name] of links) await panel.getByRole('button', { name, exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { opened: string[] }).opened))
    .toEqual(links.map(([, url]) => url));
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator('.setting-row > span')).toHaveText([
    '웹사이트',
    'GitHub',
    '문의',
    '후원하기',
    '라이선스',
    '오픈소스 고지',
  ]);
});

test('the about links need the desktop app', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '설정', exact: true });
  await settings.getByRole('tab', { name: '정보', exact: true }).click();
  const panel = settings.getByRole('tabpanel');
  for (const [name] of links)
    await expect(panel.getByRole('button', { name, exact: true })).toBeDisabled();
  await expect(panel.getByText(/^버전/)).toHaveCount(0);
});
