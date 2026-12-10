import { expect, test, type Locator } from '@playwright/test';

async function boxes(list: Locator) {
  return list.locator('.session-tab').evaluateAll((tabs) =>
    tabs.map((tab) => {
      const button = tab.querySelector<HTMLElement>('[role=tab]')!;
      const close = tab.querySelector<HTMLElement>('button:not([role=tab])');
      const parent = tab.getBoundingClientRect();
      const area = button.getBoundingClientRect();
      const end = close?.getBoundingClientRect();
      const text = tab.querySelector('.workspace-tab-title');
      const title = text?.getBoundingClientRect();
      return {
        name: button.textContent,
        width: parent.width,
        height: parent.height,
        buttonHeight: area.height,
        closeWidth: end?.width ?? 0,
        closeLeft: end ? end.left - parent.left : null,
        textY: title ? title.top - parent.top : null,
        textHeight: title?.height ?? null,
        textWidth: title?.width ?? null,
        /** The title is cut with an ellipsis. */
        cut: text ? text.scrollWidth > text.clientWidth : false,
      };
    }),
  );
}

test('editing a saved request uses the close slot for the dirty mark without moving any tab', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  const tree = page.getByRole('tree');
  await tree.getByRole('treeitem', { name: 'Billing' }).click();
  await tree.getByRole('treeitem', { name: 'GET Invoice' }).dblclick();
  const tabs = page.locator('.tab-strip');
  await expect(tabs.getByRole('tab', { name: 'GET Invoice', exact: true })).toBeVisible();
  const before = await boxes(tabs);
  await page.getByRole('tab', { name: '요청 설명' }).click();
  await page.getByRole('textbox', { name: '요청 설명' }).fill('Check paid invoices.');
  const changed = page.getByRole('tab', { name: 'GET Invoice 저장 안 됨' });
  await expect(changed).toBeVisible();
  const item = tabs.locator('.session-tab').filter({ has: changed });
  await expect(item.locator('.tab-dirty')).toBeVisible();
  expect(await boxes(tabs)).toEqual(before);
  await changed.hover();
  await expect(item.locator('.tab-cross')).toBeVisible();
  await expect(item.locator('.tab-dirty')).toBeHidden();
  expect(await boxes(tabs)).toEqual(before);
});

for (const locale of ['ko', 'en']) {
  test(`workspace tab geometry and document hints remain stable in ${locale}`, async ({
    page,
  }, info) => {
    await page.addInitScript(
      (language) => localStorage.setItem('dachsterm.locale', language),
      locale,
    );
    await page.setViewportSize({ width: 1180, height: 660 });
    await page.goto('/tests/ui/fixtures/workspace-grid.html?headers');
    const strip = page.getByRole('tablist');
    await expect(strip.getByRole('tab')).toHaveCount(5);
    const initial = await boxes(strip);
    await info.attach('wide-tabs.json', {
      body: JSON.stringify(initial),
      contentType: 'application/json',
    });
    // With room to spare a title shows whole, so tabs are as wide as their titles. Only a very
    // long one, the runner's, stops at the widest a tab gets (18rem).
    expect(initial.map((box) => box.cut)).toEqual([false, false, false, true, false]);
    expect(initial[3].width).toBe(288);
    expect(new Set(initial.map((box) => box.width)).size).toBeGreaterThan(1);
    expect(new Set(initial.map((box) => box.height)).size).toBe(1);
    expect(new Set(initial.map((box) => box.textY)).size).toBe(1);
    expect(new Set(initial.map((box) => box.textHeight)).size).toBe(1);
    expect(initial.every((box) => (box.textWidth ?? 0) >= 24 && box.closeWidth >= 20)).toBe(true);
    const request = strip.getByRole('tab', { name: 'GET Invoice' });
    const mock = strip.getByRole('tab', { name: 'Mock Invoice' });
    await expect(request).toHaveAttribute('title', /Billing.*paid.*invoice.req.json/s);
    await expect(mock).toHaveAttribute('title', /Mock.*Billing.*Invoice/s);
    const draft = strip.getByRole('tab', { name: /POST Unsaved invoice/ });
    await expect(draft).toHaveAttribute('title', locale === 'ko' ? /초안/ : /draft/i);
    await expect(draft).not.toHaveAttribute('title', /key=|fixture/);
    await request.click();
    await mock.hover();
    expect(await boxes(strip)).toEqual(initial);
    await request.press('ArrowRight');
    await expect(mock).toBeFocused();
    expect(await boxes(strip)).toEqual(initial);
    await page.setViewportSize({ width: 500, height: 620 });
    await mock.press('End');
    await expect(draft).toBeFocused();
    await expect(draft).toBeInViewport();
    const narrow = await boxes(strip);
    expect(narrow.map((box) => box.height)).toEqual(initial.map((box) => box.height));
    // Crowded, the tabs give up width instead, and none gets narrower than a short title needs.
    expect(narrow.some((box, i) => box.width < initial[i].width)).toBe(true);
    expect(narrow.every((box) => box.width >= 128 && (box.textWidth ?? 0) >= 24)).toBe(true);
    await page.setViewportSize({ width: 1180, height: 660 });
    await page.evaluate(() => window.__grid.workspace.preset('columns'));
    await expect(page.getByRole('tablist')).toHaveCount(2);
    for (const group of await page.getByRole('tablist').all()) {
      for (const box of await boxes(group)) {
        expect(box.height).toBe(initial[0].height);
        expect(box.textY).toBe(initial[0].textY);
      }
    }
    await page.getByRole('button', { name: /Mock Invoice/ }).focus();
    await page.keyboard.press('Enter');
    await expect(mock).toHaveCount(0);
  });
}
