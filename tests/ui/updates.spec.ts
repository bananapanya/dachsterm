import { expect, test } from '@playwright/test';
import type {} from './fixtures/update-install';

test('settings have an update category that needs the desktop app', async ({ page }) => {
  await page.goto('/');
  // Without a backend nothing is checked, so the title bar has no update notice.
  await expect(page.locator('.update-badge')).toHaveCount(0);
  await page.keyboard.press('Control+Comma');
  const settings = page.getByRole('dialog', { name: '설정', exact: true });
  await settings.getByRole('tab', { name: '업데이트' }).click();
  const panel = settings.getByRole('tabpanel');
  await expect(panel.getByRole('heading', { name: '업데이트' })).toBeVisible();
  await expect(panel).toContainText('데스크톱 앱에서 새 버전을 확인하고 설치합니다.');
  await expect(panel.getByRole('button', { name: '지금 확인' })).toHaveCount(0);
  // The sponsor link lives in 정보 now.
  await expect(panel.getByRole('region', { name: '후원' })).toHaveCount(0);
});

test('unsaved work blocks both the initial download and the restart after download', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/update-install.html?dirty');
  await expect(page.getByText(/^현재 버전/)).toHaveText('현재 버전 0.5.0 · 새 버전 0.6.0');
  await expect(page.getByRole('checkbox', { name: '업데이트 자동 확인' })).toBeChecked();
  await expect(page.getByRole('button', { name: '지금 확인' })).toBeEnabled();
  const download = page.getByRole('button', { name: '내려받아 설치' });
  const notice = page.getByRole('alert');
  await download.click();
  await expect(notice).toContainText('저장하지 않은 작업');
  expect(await page.evaluate(() => window.updateFixture.calls)).toEqual([]);
  await page.evaluate(() => window.updateFixture.dirty(false));
  await download.click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.evaluate(() => window.updateFixture.dirty(true));
  await page.evaluate(() => window.updateFixture.finish!());
  await expect(notice).toContainText('저장하지 않은 작업');
  const install = page.getByRole('button', { name: '설치 후 다시 시작' });
  await install.click();
  expect(await page.evaluate(() => window.updateFixture.calls)).toEqual(['update_download']);
  await page.evaluate(() => window.updateFixture.dirty(false));
  await install.click();
  await expect(page.locator('dialog .dialog-close')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => window.updateFixture.calls)).toEqual([
    'update_download',
    'update_install',
  ]);
});

test('leaving settings during download defers installation until requested again', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/update-install.html');
  await page.getByRole('button', { name: '내려받아 설치' }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => window.updateFixture.finish!());
  await page.getByRole('button', { name: '열기' }).click();
  await expect(page.getByRole('button', { name: '설치 후 다시 시작' })).toBeVisible();
  expect(await page.evaluate(() => window.updateFixture.calls)).toEqual(['update_download']);
});

test('a clean update proceeds in one click and a failed install releases settings', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/update-install.html?fail');
  await page.getByRole('button', { name: '내려받아 설치' }).click();
  await page.waitForFunction(() => !!window.updateFixture.finish);
  await page.evaluate(() => window.updateFixture.finish!());
  await expect(page.getByRole('alert')).toHaveText('현재 버전 0.5.0 · 설치 실패');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
