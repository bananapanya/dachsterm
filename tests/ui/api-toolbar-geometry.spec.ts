import { expect, test, type Locator } from '@playwright/test';

async function centerY(el: Locator) {
  const box = await el.boundingBox();
  expect(box).not.toBeNull();
  return box!.y + box!.height / 2;
}

async function controlCanBeClicked(el: Locator) {
  const geometry = await el.evaluate((control) => {
    const { x, y, width, height } = control.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return { height, clickable: !!hit && control.contains(hit) };
  });
  expect(geometry.height).toBeGreaterThanOrEqual(24);
  expect(geometry.clickable).toBe(true);
}

for (const locale of ['ko', 'en']) {
  for (const width of [360, 1280]) {
    test(`API request, response and sidebar toolbar geometry at ${width}px in ${locale}`, async ({
      page,
    }) => {
      await page.addInitScript(
        (locale) => localStorage.setItem('dachsterm.locale', locale),
        locale,
      );
      await page.setViewportSize({ width, height: 780 });
      await page.goto('/tests/ui/fixtures/api-request.html?response=orders&headerTable');
      const address = page.locator('.api-request-address');
      const method = address.locator('.api-method-picker select');
      const urlLine = address.locator('.api-url-editor .view-line').first();
      const send = address.locator('.api-send > button').first();
      const options = address.locator('.api-send > button').nth(1);
      await expect(urlLine).toBeVisible();
      const sendY = await centerY(send);
      for (const control of [method, urlLine, options]) {
        expect(Math.abs((await centerY(control)) - sendY)).toBeLessThanOrEqual(1);
      }
      const save = page.locator('.api-save > button:only-child');
      const corners = await save.evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.borderStartStartRadius, style.borderStartEndRadius];
      });
      expect(corners[0]).toBe(corners[1]);

      await method.selectOption('');
      const custom = address.locator('.api-method-picker input');
      await custom.fill('PROPFIND');
      await custom.press('Tab');
      await controlCanBeClicked(custom);
      await controlCanBeClicked(method);
      await method.selectOption('GET');
      await expect(custom).toHaveCount(0);
      await send.click();

      const response = page.locator('.api-response');
      await expect(response.locator('.api-response-summary')).toContainText('200 OK');
      const actions = response.locator('.api-response-summary button');
      expect(
        Math.abs((await centerY(actions.first())) - (await centerY(actions.last()))),
      ).toBeLessThanOrEqual(1);
      const tabs = response.locator('.api-response-nav button');
      for (const tab of await tabs.all()) {
        await tab.focus();
        const box = await tab.boundingBox();
        expect(box!.height).toBe(32);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      }

      await page.goto('/tests/ui/fixtures/api-collections.html?tree&history');
      const sidebar = page.locator('.api-sidebar');
      await expect(sidebar.getByRole('treeitem', { name: '주문', exact: true })).toBeVisible();
      const bounds = await sidebar.boundingBox();
      for (const button of await sidebar.locator('.api-sidebar-actions button').all()) {
        const box = await button.boundingBox();
        expect(box!.height).toBe(32);
        expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
      }
      await sidebar.locator('.api-sidebar-views button').last().click();
      const entry = sidebar.locator('.api-history-entry').first();
      await expect(entry).toBeVisible();
      const actionsRow = entry.locator('..');
      const saveHistory = actionsRow.locator('.api-history-save');
      const more = actionsRow.locator('.api-history-more');
      expect(Math.abs((await centerY(saveHistory)) - (await centerY(more)))).toBeLessThanOrEqual(1);
    });
  }
}
