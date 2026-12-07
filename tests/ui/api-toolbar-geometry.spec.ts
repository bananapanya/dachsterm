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

test('the English sidebar keeps both actions on one line when only the performance icon fits', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('dachsterm.locale', 'en'));
  await page.goto('/tests/ui/fixtures/api-collections.html?tree');
  const sidebar = page.locator('.workspace-sidebar');
  const actions = sidebar.locator('.api-sidebar-actions');
  const primary = actions.getByRole('button', { name: 'New API request' });
  const performance = actions.getByRole('button', { name: 'Performance test' });
  await expect(performance).toHaveAttribute('title', 'API performance test');
  for (const width of [180, 240, 320]) {
    await sidebar.evaluate((el, width) => {
      el.style.width = width + 'px';
    }, width);
    const [a, b] = await Promise.all([primary.boundingBox(), performance.boundingBox()]);
    expect([a!.height, b!.height, a!.y - b!.y]).toEqual([32, 32, 0]);
    await controlCanBeClicked(performance);
    const [labelVisible, iconVisible] = await performance.evaluate((button) => {
      const box = button.getBoundingClientRect();
      return [button.querySelector('span:last-child'), button.querySelector('svg')].map((child) => {
        const r = child!.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.top >= box.top &&
          r.bottom <= box.bottom &&
          r.left >= box.left &&
          r.right <= box.right
        );
      });
    });
    expect(iconVisible).toBe(true);
    if (width !== 240) expect(labelVisible).toBe(width === 320);
  }
});

for (const locale of ['ko', 'en']) {
  test(`API sidebar tabs and history metadata fit their controls across widths in ${locale}`, async ({
    page,
  }) => {
    await page.addInitScript((value) => localStorage.setItem('dachsterm.locale', value), locale);
    await page.goto('/tests/ui/fixtures/api-collections.html?tree&history');
    const sidebar = page.locator('.workspace-sidebar');
    const tabs = sidebar.getByRole('tablist');
    await tabs.getByRole('tab').nth(1).click();
    const entry = sidebar.locator('.api-history-entry').first();
    await expect(entry).toContainText('/order?');
    for (const [width, font] of [
      [180, 12],
      [224, 12],
      [240, 12],
      [320, 12],
      [400, 12],
      [180, 18],
      [240, 18],
      [321, 18],
    ]) {
      await sidebar.evaluate(
        (el, [size, font]) => {
          el.style.width = size + 'px';
          el.style.setProperty('--font-small', font + 'px');
        },
        [width, font],
      );
      const containment = await tabs.evaluate((nav) =>
        [...nav.querySelectorAll('button')].every((tab) => {
          const hit = tab.getBoundingClientRect();
          const visible = [...tab.children]
            .map((child) => child.getBoundingClientRect())
            .filter((rect) => rect.width > 0);
          return (
            visible.length > 0 &&
            visible.every((rect) => rect.left >= hit.left && rect.right <= hit.right) &&
            hit.right <= nav.getBoundingClientRect().right + 1
          );
        }),
      );
      expect(containment).toBe(true);
      expect(
        await entry.evaluate((button) => {
          const hit = button.getBoundingClientRect();
          return [...button.querySelectorAll('.api-history-meta > *')].every((el) => {
            const rect = el.getBoundingClientRect();
            return rect.left >= hit.left && rect.right <= hit.right && rect.bottom <= hit.bottom;
          });
        }),
      ).toBe(true);
      if (width === 180) {
        expect((await entry.locator('.api-history-path').boundingBox())!.width).toBeGreaterThan(
          (await entry.locator('.api-history-host').boundingBox())!.width,
        );
      }
    }
  });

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
      await sidebar
        .getByRole('tab', { name: locale === 'ko' ? '요청 기록' : 'Request history', exact: true })
        .click();
      const entry = sidebar.locator('.api-history-entry').first();
      await expect(entry).toBeVisible();
      const actionsRow = entry.locator('..');
      const saveHistory = actionsRow.locator('.api-history-save');
      const more = actionsRow.locator('.api-history-more');
      expect(Math.abs((await centerY(saveHistory)) - (await centerY(more)))).toBeLessThanOrEqual(1);
    });
  }
}

test('compact request chrome keeps the path and exposes the active settings tab without losing focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/tests/ui/fixtures/api-request.html?origin=web');
  const path = page.locator('.api-request-path');
  const origin = page.locator('.api-request-context button');
  await expect(origin).toBeVisible();
  expect(await path.locator('strong').evaluate((el) => el.clientWidth >= el.scrollWidth)).toBe(
    true,
  );
  const save = page.locator('.api-save > button').first();
  expect(Math.abs((await centerY(origin)) - (await centerY(save)))).toBeLessThanOrEqual(1);
  await origin.click();
  await expect(origin).toBeFocused();
  const tablist = page.getByRole('tablist', { name: '요청', exact: true });
  const selected = tablist.locator('[aria-selected="true"]');
  await expect(selected).toHaveText('설정');
  expect(
    (await selected.boundingBox())!.x + (await selected.boundingBox())!.width,
  ).toBeLessThanOrEqual(360);
  const legend = page.locator('.api-origin legend');
  expect((await legend.boundingBox())!.x).toBe(
    (await page.locator('.api-request-settings > label').first().boundingBox())!.x,
  );
  await selected.press('End');
  await expect(tablist.getByRole('tab', { name: '요청 설명' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tablist.getByRole('tab', { name: 'Params' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(tablist.locator(':focus')).toHaveCount(0);
});
