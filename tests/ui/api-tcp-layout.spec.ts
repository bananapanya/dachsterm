import { expect, test } from '@playwright/test';

test('the TCP form, record dialog and current environment values fit a narrow workspace', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 420 });
  await page.goto('/tests/ui/fixtures/api-request.html?tcp');
  const pane = page.locator('.tcp-pane');
  await expect(pane.getByRole('radio', { name: '기본 설정 따르기 (직접 연결)' })).toBeChecked();
  await expect(pane.getByRole('radio', { name: 'SSH 서버 경유' })).toBeVisible();
  await expect(pane.getByRole('list')).toContainText('주고받은 메시지');
  await pane.getByLabel('포트', { exact: true }).fill('8732');
  await expect(pane.getByRole('button', { name: '저장', exact: true }).first()).toBeEnabled();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(pane.getByRole('button', { name: '저장', exact: true }).first()).toBeDisabled();
  await pane.getByRole('button', { name: '연결 설정' }).focus();
  await page.keyboard.press('Enter');
  const settings = pane.getByRole('button', { name: '연결 설정' });
  await expect(settings).toHaveAttribute('aria-pressed', 'true');
  await pane.getByRole('button', { name: '전문 레이아웃 편집' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '저장' })).toBeInViewport();
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(pane.getByRole('button', { name: '전문 레이아웃 편집' })).toBeFocused();

  await page.goto('/tests/ui/fixtures/api-request.html');
  await page.getByRole('combobox', { name: '환경', exact: true }).selectOption('edit');
  const row = page.getByRole('row').filter({ has: page.getByLabel('1행 이름') });
  const value = row.getByRole('textbox', { name: '값', exact: true });
  await expect(value).toHaveValue('localhost');
  const rect = await value.boundingBox();
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(360);
});
