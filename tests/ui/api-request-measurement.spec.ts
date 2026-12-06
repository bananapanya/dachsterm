import { expect, test } from '@playwright/test';

test('send options open independent measurement forms without starting a run', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  const method = page.getByRole('combobox', { name: '메서드', exact: true });
  await method.selectOption('POST');
  const address = page.getByTestId('api-url').getByRole('textbox');
  await address.focus();
  await page.keyboard.insertText('https://inventory.example.test/orders');
  await page.getByRole('tab', { name: 'Body', exact: true }).click();
  await page.getByRole('radio', { name: 'Raw', exact: true }).check();
  await page.locator('.api-body-editor').getByRole('textbox').focus();
  await page.keyboard.insertText('{"count":3}');
  const prepare = async () => {
    await page.getByRole('button', { name: '보내기 옵션' }).click();
    await page.getByRole('menuitem', { name: '이 요청으로 서버 성능 테스트…' }).click();
    return page.getByTestId('api-server-measure').filter({ visible: true });
  };
  const pane = await prepare();
  await expect(pane.getByLabel('서버 URL')).toHaveValue('https://inventory.example.test/orders');
  await expect(pane.getByLabel('메서드')).toHaveValue('POST');
  await expect(pane.getByLabel('Content-Type')).toHaveValue('application/json');
  await expect(pane.locator('textarea')).toHaveValue('{"count":3}');
  await expect(pane.getByRole('button', { name: '실행', exact: true })).toBeEnabled();
  await expect(pane.locator('tbody')).toHaveCount(0);
  await page.getByRole('tab', { name: /POST 새 API 요청/ }).click();
  await method.selectOption('');
  await page.locator('.api-method-picker input').fill('PROPFIND');
  const custom = await prepare();
  await expect(custom.getByLabel('메서드')).toHaveValue('');
  await expect(custom.getByLabel('메서드')).toContainText('PROPFIND');
  await expect(custom.getByRole('button', { name: '실행', exact: true })).toBeDisabled();
  await expect(page.getByRole('tab', { name: /서버 성능 테스트/ })).toHaveCount(2);
});
