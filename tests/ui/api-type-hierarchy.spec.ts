import { expect, test } from '@playwright/test';

for (const locale of ['ko', 'en']) {
  test(`sidebar action icons and labels stay visible in a narrow ${locale} sidebar`, async ({
    page,
  }) => {
    await page.addInitScript((value) => localStorage.setItem('dachsterm.locale', value), locale);
    await page.goto('/tests/ui/fixtures/api-collections.html?tree');
    const actions = page.locator('.api-sidebar-actions');
    await expect(actions.getByRole('button')).toHaveCount(2);
    for (const width of [180, 240, 320]) {
      await page.locator('.workspace-sidebar').evaluate((el, size) => {
        el.style.width = size + 'px';
      }, width);
      const tops = await actions
        .locator('button')
        .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      for (const button of await actions.getByRole('button').all()) {
        await expect(button.locator('svg')).toHaveCSS('width', '14px');
        expect(await button.innerText()).not.toBe('');
      }
      expect(await actions.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
        1,
      );
    }
  });
}

test('switching API lists gives only the current tab the selected sidebar weight', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree&history');
  const api = page.getByRole('tab', { name: 'API', exact: true });
  await api.click();
  const selectedWeight = await api.evaluate((tab) => getComputedStyle(tab).fontWeight);
  const tabs = page.getByRole('tablist', { name: 'API 목록 보기' });
  const collections = tabs.getByRole('tab', { name: '컬렉션' });
  const history = tabs.getByRole('tab', { name: '요청 기록' });
  await expect(collections).toHaveCSS('font-weight', selectedWeight);
  await expect(history).not.toHaveCSS('font-weight', selectedWeight);
  await history.click();
  await expect(history).toHaveCSS('font-weight', selectedWeight);
  await expect(collections).not.toHaveCSS('font-weight', selectedWeight);
});

test('the current request name and selected response tab stand apart from their neighbours', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html');
  const activeTab = page.getByRole('tab', { name: 'Params', exact: true });
  await expect(activeTab).toBeVisible();
  const weight = await activeTab.evaluate((tab) => getComputedStyle(tab).fontWeight);
  const path = page.locator('.api-request-path');
  await expect(path.locator('strong')).toHaveText('Orders');
  await expect(path.locator('strong')).toHaveCSS('font-weight', weight);
  await expect(path.locator('.api-request-parents')).not.toHaveCSS('font-weight', weight);
  const code = page.getByTestId('api-url').locator('.view-lines').first();
  await expect(code).toHaveCSS('font-family', /monospace/i);

  await page.getByRole('textbox', { name: 'URL', exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+Enter');
  const sections = page.getByRole('navigation', { name: '응답', exact: true });
  const body = sections.getByRole('button', { name: '본문', exact: true });
  const headers = sections.getByRole('button', { name: /헤더/ });
  await expect(body).toHaveCSS('font-weight', weight);
  await expect(headers).not.toHaveCSS('font-weight', weight);
  await headers.click();
  await expect(headers).toHaveCSS('font-weight', weight);
  await expect(body).not.toHaveCSS('font-weight', weight);
});

test('runner and performance plan headings stand apart from editable values', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-request.html?runner&runState=mixed');
  const targets = page.locator('.api-run-list-head label');
  const config = page.locator('.api-run-settings h3');
  await expect(targets).toHaveCSS('font-size', '14px');
  await expect(config).toHaveCSS('font-size', '14px');
  await expect(targets).toHaveCSS('font-weight', '600');
  await expect(config).toHaveCSS('font-weight', '600');

  await page.goto('/tests/ui/fixtures/server-measurement.html');
  const plan = page.locator('.api-measure-plan');
  await expect(plan.locator('legend')).toHaveCSS('font-size', '14px');
  await expect(plan.locator('.api-measure-settings label').first()).toHaveCSS('font-weight', '500');
  await expect(plan.getByRole('spinbutton').first()).toHaveCSS('font-weight', '400');
});
