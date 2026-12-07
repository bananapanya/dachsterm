import { expect, test } from '@playwright/test';

test('Monaco body, raw response and diff share a persistent font size while the URL keeps its UI size', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?response=xml');
  const bodyTab = page.getByRole('tab', { name: 'Body', exact: true });
  await bodyTab.click();
  const type = page.getByRole('combobox', { name: '원문 형식' });
  await page.getByRole('radio', { name: 'Raw', exact: true }).check();
  await type.selectOption('json');
  const body = page.locator('.api-body-editor');
  const font = page.getByRole('combobox', { name: '글꼴 크기', exact: true }).first();
  const url = page.getByTestId('api-url').locator('.view-lines').first();
  await expect(url).toHaveCSS('font-size', '13px');
  await expect(body.locator('.view-lines')).toHaveCSS('font-size', '13px');
  await expect(font.locator('option:checked')).toContainText('13 px');
  await font.selectOption('22');
  await expect(body.locator('.view-lines')).toHaveCSS('font-size', '22px');
  await page.getByRole('radio', { name: 'SOAP', exact: true }).check();
  await expect(body.locator('.view-lines')).toHaveCSS('font-size', '22px');
  await expect(url).toHaveCSS('font-size', '13px');
  // A settings change in another window is delivered to this open Monaco instance.
  await page.evaluate(() => {
    localStorage.setItem('dachsterm.theme', 'github-dark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'dachsterm.theme' }));
  });
  await expect(body.locator('.monaco-editor')).toHaveClass(/vs-dark/);
  await expect(body.locator('.view-lines')).toHaveCSS('font-size', '22px');
  await page.reload();
  await bodyTab.click();
  await page.getByRole('radio', { name: 'Raw', exact: true }).check();
  await type.selectOption('xml');
  await expect(font).toHaveValue('22');
  await expect(body.locator('.view-lines')).toHaveCSS('font-size', '22px');
  const send = page.getByRole('button', { name: '보내기', exact: true });
  const response = page.getByRole('region', { name: '응답' });
  await send.click();
  const view = response.getByRole('group', { name: '본문 표시 방식' });
  await expect(response.getByRole('button', { name: '서식', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(response.locator('.view-lines')).toHaveCSS('font-size', '22px');
  await response.getByRole('button', { name: '서식', exact: true }).click();
  const readFont = response.getByRole('combobox', { name: '글꼴 크기' });
  await readFont.selectOption('18');
  await expect(response.locator('.view-lines')).toHaveCSS('font-size', '18px');
  await expect(body.locator('.view-lines')).toHaveCSS('font-size', '18px');
  await send.click();
  await view.getByRole('button', { name: '이전 응답과 비교', exact: true }).click();
  const diff = response.locator('.monaco-diff-editor');
  await expect(diff).toContainText('v2');
  await readFont.selectOption('24');
  await expect(diff.locator('.modified .view-lines[role="presentation"]')).toHaveCSS(
    'font-size',
    '24px',
  );
  await readFont.selectOption('');
  await expect(body.locator('.view-lines')).toHaveCSS('font-size', '13px');
  await expect(diff.locator('.modified .view-lines[role="presentation"]')).toHaveCSS(
    'font-size',
    '13px',
  );
  await expect(url).toHaveCSS('font-size', '13px');
});

test('older editor settings and invalid saved size fall back to the active theme', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'dachsterm.editor.view',
      JSON.stringify({ wrap: true, whitespace: false, fontSize: -4 }),
    );
  });
  await page.goto('/tests/ui/fixtures/api-request.html');
  await page.getByRole('tab', { name: 'Body', exact: true }).click();
  await page.getByRole('radio', { name: 'Raw', exact: true }).check();
  const size = page.getByRole('combobox', { name: '글꼴 크기', exact: true });
  await expect(size).toHaveValue('');
  await expect(page.locator('.api-body-editor .view-lines')).toHaveCSS('font-size', '13px');
  await size.selectOption('17');
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('dachsterm.editor.view') ?? '{}')),
  ).toEqual({ wrap: true, whitespace: false, fontSize: 17 });
});
