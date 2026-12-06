import { expect, test } from '@playwright/test';

test('runner distinguishes an empty history from a setup error and leaves the request choices editable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto('/tests/ui/fixtures/api-request.html?runner&runState=invalid');
  const pane = page.locator('.api-runner');
  await pane.getByRole('button', { name: '실행 결과', exact: true }).click();
  await expect(pane.getByText('실행 기록이 없습니다.')).toBeVisible();
  await expect(pane.getByRole('button', { name: '결과 내보내기' })).toHaveCount(0);
  await expect(pane.getByLabel('최근 실행')).toBeDisabled();
  await pane.getByRole('button', { name: '실행 설정', exact: true }).click();
  await pane.getByRole('button', { name: '실행', exact: true }).click();
  await expect(pane.getByRole('alert')).toContainText('orders.req.json');
  await expect(pane.getByRole('alert')).toContainText('checks[0].selector');
  await expect(pane.getByRole('button', { name: '실행 설정', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(pane.getByRole('checkbox', { name: '주문 조회' })).toBeChecked();
});

for (const [state, width] of [
  ['passed', 1040],
  ['mixed', 390],
] as const) {
  test(`runner ${state} report shows individual responses and uses one vertical scroll at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 650 });
    await page.goto('/tests/ui/fixtures/api-request.html?runner&runState=' + state);
    const pane = page.locator('.api-runner');
    await pane.getByRole('spinbutton', { name: '반복 횟수' }).fill('3');
    await pane.getByRole('button', { name: '실행', exact: true }).click();
    const report = pane.locator('.api-run-report');
    const mixed = state === 'mixed';
    await expect(report.locator('dl')).toHaveAccessibleName(
      mixed ? /^총 12건 · 통과 9 · 실패 3/ : /^총 12건 · 통과 12 · 실패 0/,
    );
    const table = report.getByRole('table', { name: '반복별 요청 결과' });
    await expect(table.getByRole('columnheader')).toHaveCount(5);
    const chosen = table.getByRole('button', {
      name: mixed ? /^실패 · 주문 생성 · 2회차/ : /^통과 · 주문 조회 · 2회차/,
    });
    await chosen.focus();
    await chosen.press('Enter');
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    const details = report.locator('.api-run-cell');
    await expect(details).toContainText(mixed ? 'HTTP 503' : 'HTTP 200');
    await expect(details).toContainText(mixed ? 'temporarily unavailable' : '"orders":12');
    const layout = await pane.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      const matrix = el.querySelector('.api-run-matrix')!;
      return {
        rootX: el.scrollWidth - el.clientWidth,
        tableX: matrix.scrollWidth - matrix.clientWidth,
        nestedY: [...el.querySelectorAll('*')].filter(
          (n) =>
            ['auto', 'scroll'].includes(getComputedStyle(n).overflowY) &&
            n.scrollHeight > n.clientHeight + 1,
        ).length,
      };
    });
    expect(layout.rootX).toBeLessThanOrEqual(1);
    expect(layout.nestedY).toBe(0);
    if (width === 390) {
      expect(layout.tableX).toBeGreaterThan(0);
      await expect(pane.getByRole('button', { name: '기능 테스트', exact: true })).toBeInViewport();
    }
  });
}
