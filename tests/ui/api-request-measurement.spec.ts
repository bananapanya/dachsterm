import { expect, test } from '@playwright/test';

test('send options reuse the current request in a performance test without starting a run', async ({
  page,
}) => {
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
    await page.getByRole('menuitem', { name: '이 요청으로 API 성능 테스트…' }).click();
    return page.getByTestId('api-server-measure').filter({ visible: true });
  };
  const pane = await prepare();
  const selected = pane.getByRole('region', { name: '선택한 요청' });
  await expect(selected).toContainText('https://inventory.example.test/orders');
  await expect(selected).toContainText('POST');
  await expect(selected).toContainText('application/json');
  await expect(pane.getByRole('button', { name: '실행', exact: true })).toBeEnabled();
  await expect(pane.locator('tbody')).toHaveCount(0);
  await selected.getByRole('button', { name: '요청 편집' }).click();
  await page.getByRole('tab', { name: /POST inventory\.example\.test\/orders/ }).click();
  await method.selectOption('');
  await page.locator('.api-method-picker input').fill('PROPFIND');
  const custom = await prepare();
  await expect(custom.getByRole('region', { name: '선택한 요청' })).toContainText('PROPFIND');
  await expect(
    custom.getByRole('status').filter({ hasText: '메서드는 성능 테스트' }),
  ).toBeVisible();
  await expect(custom.getByRole('button', { name: '실행', exact: true })).toBeDisabled();
  await expect(page.getByRole('tab', { name: /API 성능 테스트/ })).toHaveCount(2);
});
