import { expect, test } from '@playwright/test';

test('run history keeps the checkbox beside the title and aligns numeric column edges', async ({
  page,
}) => {
  await page.setViewportSize({ width: 3840, height: 1080 });
  await page.goto('/tests/ui/fixtures/server-measurement.html?history');
  await page.getByRole('tab', { name: '실행 기록' }).click();
  const table = page.getByRole('table', { name: '실행 기록', exact: true });
  await expect(table.getByRole('checkbox')).toHaveCount(4);
  const defaultFont = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--font-small'),
  );
  for (const width of [3840, 360]) {
    await page.setViewportSize({ width, height: 900 });
    for (const enlarged of [false, true]) {
      await page.evaluate(
        (value) => document.documentElement.style.setProperty('--font-small', value),
        enlarged ? '18px' : defaultFont,
      );
      const layout = await table.evaluate((table) => {
        const first = table.querySelector('tbody tr')!;
        const title = first.querySelector('strong')!.getBoundingClientRect();
        const check = first.querySelector('input')!.getBoundingClientRect();
        const end = (cell: Element) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return range.getBoundingClientRect().right;
        };
        const header = table.querySelector('thead tr')!;
        return {
          width: table.getBoundingClientRect().width,
          gap: title.left - check.right,
          middle: check.top + check.height / 2,
          top: title.top,
          bottom: title.bottom,
          columnGaps: [2, 3, 4, 5].map((i) =>
            Math.abs(end(header.children[i]) - end(first.children[i])),
          ),
          pageWidth: document.documentElement.scrollWidth,
        };
      });
      expect(layout.gap).toBeGreaterThan(0);
      expect(layout.gap).toBeLessThan(20);
      expect(layout.middle).toBeGreaterThanOrEqual(layout.top);
      expect(layout.middle).toBeLessThanOrEqual(layout.bottom);
      expect(Math.max(...layout.columnGaps)).toBeLessThanOrEqual(1);
      expect(layout.width).toBeLessThan(1300);
      expect(layout.pageWidth).toBeLessThanOrEqual(width);
    }
  }
});

test('Mock registry stacks service details compactly and caps the desktop route list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 3840, height: 1080 });
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&registry');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  await page.getByRole('tab', { name: 'Mock 서비스' }).click();
  const registry = page.getByTestId('api-mock-services');
  await registry.getByRole('button', { name: '새 서비스' }).click();
  const service = registry.getByRole('listitem').first();
  await expect(service).toContainText('자동 포트');
  const list = page.locator('.api-mock-pane:visible .api-mock-index');
  await expect(list).toBeVisible();
  const index = await list.boundingBox();
  expect(index!.width).toBeLessThanOrEqual(416);
  const defaultFont = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--font-small'),
  );
  for (const enlarged of [false, true]) {
    await page.evaluate(
      (value) => document.documentElement.style.setProperty('--font-small', value),
      enlarged ? '18px' : defaultFont,
    );
    const layout = await service.evaluate((li) => {
      const name = li.querySelector('strong')!.getBoundingClientRect();
      const address = li.querySelector('button span')!.getBoundingClientRect();
      const status = li.querySelector('small')!.getBoundingClientRect();
      const row = li.getBoundingClientRect();
      return {
        height: row.height,
        indent: Math.max(name.x, address.x, status.x) - row.x,
        nameGap: address.top - name.bottom,
        portGap: status.top - address.bottom,
        last: status.bottom - row.bottom,
      };
    });
    expect(layout.height).toBeGreaterThanOrEqual(45);
    if (!enlarged) expect(layout.height).toBeLessThanOrEqual(60);
    expect(layout.indent).toBeLessThanOrEqual(1);
    expect(layout.nameGap).toBeGreaterThanOrEqual(-1);
    expect(layout.portGap).toBeGreaterThanOrEqual(-1);
    expect(layout.last).toBeLessThanOrEqual(0);
  }
});
