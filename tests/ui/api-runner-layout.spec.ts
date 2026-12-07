import { expect, test } from '@playwright/test';

for (const width of [500, 1040]) {
  test(`runner retains ordered collection choices and keeps the single-target performance form separate at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 920 });
    await page.goto('/tests/ui/fixtures/api-request.html?runner');
    const functional = page.getByRole('button', { name: '기능 테스트', exact: true });
    const performance = page.getByRole('button', { name: '성능 테스트', exact: true });
    const choices = page.getByRole('region', { name: '대상 요청' });
    const settings = page.getByRole('region', { name: '실행 설정' });
    const advanced = settings.locator('summary', { hasText: '고급 설정' });
    await expect(settings.getByLabel('실패 시')).toBeHidden();
    await advanced.click();
    await expect(settings.getByLabel('실패 시')).toBeVisible();
    await expect(settings.getByRole('radio', { name: 'SSH 서버 경유' })).toBeVisible();
    await expect(settings.getByRole('radio', { name: '리모트', exact: true })).toHaveCount(0);
    await advanced.click();
    const overflow = await page.locator('.api-runner').evaluate((panel) => ({
      horizontal: panel.scrollWidth - panel.clientWidth,
      nested: [...panel.querySelectorAll('*')].filter((e) => {
        const css = getComputedStyle(e);
        return ['auto', 'scroll'].includes(css.overflowY) && e.scrollHeight > e.clientHeight + 2;
      }).length,
    }));
    expect(overflow.horizontal).toBeLessThanOrEqual(1);
    expect(overflow.nested).toBe(0);
    const first = choices.getByRole('checkbox', { name: '주문 조회' });
    const selectAll = choices.getByRole('checkbox', { name: '모든 요청 선택' });
    await expect(first).toBeChecked();
    await expect(choices.getByText('PATCH', { exact: true })).toBeVisible();
    await selectAll.uncheck();
    await expect(settings.getByRole('button', { name: '실행', exact: true })).toBeDisabled();
    await first.check();
    await choices.getByRole('checkbox', { name: '주문 생성' }).check();
    await expect(selectAll).toHaveJSProperty('indeterminate', true);
    await choices.getByRole('button', { name: '주문 생성 위로 이동' }).click();
    await expect(choices.locator('[data-path]').first()).toHaveAttribute(
      'data-path',
      'create.req.json',
    );
    await settings.getByRole('spinbutton', { name: '반복 횟수' }).fill('3');
    await settings.getByRole('button', { name: 'CSV·JSON 데이터 선택' }).click();
    await expect(settings).toContainText('총 12회 전송');
    const [listRect, settingsRect] = await Promise.all([
      choices.boundingBox(),
      settings.boundingBox(),
    ]);
    if (width === 1040) expect(settingsRect!.x).toBeGreaterThan(listRect!.x + listRect!.width - 1);
    else expect(settingsRect!.y).toBeGreaterThanOrEqual(listRect!.y + listRect!.height);
    await performance.click();
    await expect(choices).toBeHidden();
    const measure = page.getByTestId('api-server-measure');
    const source = measure.getByRole('complementary', { name: '측정할 요청' });
    await expect(source.getByRole('tab', { name: '컬렉션' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await source.getByRole('button', { name: /GET 주문 조회/ }).click();
    const selectedRequest = measure.getByRole('region', { name: '선택한 요청' });
    await expect(selectedRequest).toContainText('https://example.test/orders');
    await functional.click();
    await expect(measure).toBeHidden();
    await expect(settings).toContainText('총 12회 전송');
    await expect(choices.locator('[data-path]').first()).toHaveAttribute(
      'data-path',
      'create.req.json',
    );
    await performance.click();
    await expect(selectedRequest).toContainText('https://example.test/orders');
  });
}
test('runner keeps mode controls visible when a narrow setup scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 360 });
  await page.goto('/tests/ui/fixtures/api-request.html?runner');
  const pane = page.locator('.api-runner');
  const toolbar = pane.locator('.api-run-toolbar');
  await expect(pane.getByRole('checkbox', { name: '주문 조회' })).toBeVisible();
  const initial = await toolbar.boundingBox();
  const scroll = await pane.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scroll).toBeGreaterThan(10);
  const after = await toolbar.boundingBox();
  expect(Math.abs(after!.y - initial!.y)).toBeLessThanOrEqual(1);
  await expect(toolbar.getByRole('button', { name: '성능 테스트', exact: true })).toBeInViewport();
  await expect(pane.getByRole('button', { name: '실행', exact: true })).toBeInViewport();
});
