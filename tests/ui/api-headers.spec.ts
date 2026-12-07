import { expect, test, type Locator } from '@playwright/test';

async function fits(table: Locator) {
  await expect(table).toBeVisible();
  const bounds = await table.evaluate((el) => {
    const panel = el.closest('.api-request-fields, .api-response-slot')!;
    return {
      table: el.getBoundingClientRect().right,
      panel: panel.getBoundingClientRect().right,
      width: panel.clientWidth,
      scroll: panel.scrollWidth,
    };
  });
  expect(bounds.table).toBeLessThanOrEqual(bounds.panel + 1);
  expect(bounds.scroll).toBeLessThanOrEqual(bounds.width + 1);
}

for (const width of [500, 1040]) {
  test(`request header and parameter tables remain editable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/tests/ui/fixtures/api-request.html?headerTable');
    await page.getByRole('tab', { name: /^Headers/ }).click();
    const headers = page.getByRole('table', { name: 'Headers', exact: true });
    await fits(headers);
    await expect(headers.getByRole('columnheader', { name: '설명' })).toBeVisible();
    await expect(headers.getByText('••••')).toBeVisible();
    await expect(headers).not.toContainText('sample-masked-content');
    const automatic = page.getByRole('button', { name: /자동 헤더/ });
    await expect(automatic).toHaveAttribute('aria-expanded', 'false');
    await expect(headers.getByRole('rowheader', { name: 'Host', exact: true })).toHaveCount(0);
    await automatic.click();
    await expect(headers.getByRole('rowheader', { name: 'Host', exact: true })).toBeVisible();
    await headers.getByLabel('3행 이름').fill('hOsT');
    await headers.getByLabel('3행 값').fill('client.example.test');
    await expect(automatic).toContainText('2개');
    await headers.getByLabel('3행 사용').uncheck();
    await expect(automatic).toContainText('3개');
    await headers.getByLabel('3행 삭제').click();
    await expect(headers.getByLabel('3행 이름')).toHaveValue('');
    await automatic.click();
    await expect(headers.getByRole('rowheader', { name: 'Accept-Language' })).toBeVisible();

    await page.getByRole('tab', { name: 'Params', exact: true }).click();
    const params = page.getByRole('table', { name: 'Params' });
    await fits(params);
    await params.getByLabel('3행 이름').fill('include');
    await params.getByLabel('3행 값').fill('owner');
    await params.getByLabel('3행 설명').fill('연관 항목');
    await expect(params.getByLabel('3행 설명')).toHaveValue('연관 항목');
    const url = page.getByTestId('api-url').locator('.view-lines');
    await expect(url).toContainText('include=owner');
    await params.getByLabel('3행 사용').uncheck();
    await expect(url).not.toContainText('include=owner');
  });
  test(`response header values wrap and each duplicate can be copied at ${width}px`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/tests/ui/fixtures/api-request.html?headerTable');
    await page.getByRole('button', { name: '보내기', exact: true }).click();
    const response = page.getByRole('region', { name: '응답' });
    await response.getByRole('button', { name: '헤더 (5)' }).click();
    const table = response.getByRole('table', { name: '헤더' });
    await fits(table);
    const toolbar = response.locator('.api-response-header');
    await expect(toolbar.getByText('200 OK')).toBeVisible();
    const layout = await toolbar.evaluate((el) => {
      const nav = el.querySelector('nav')!.getBoundingClientRect();
      const summary = el.querySelector('.api-response-summary')!.getBoundingClientRect();
      return {
        fits: el.scrollWidth <= el.clientWidth + 1,
        sameLine: nav.top < summary.bottom && summary.top < nav.bottom,
      };
    });
    expect(layout.fits).toBe(true);
    if (width === 1040) expect(layout.sameLine).toBe(true);
    await expect(table.getByRole('rowheader', { name: 'Vary', exact: true })).toHaveCount(2);
    const vary = table.getByRole('row', { name: /Vary Accept-Language/ });
    const copy = vary.getByRole('button', { name: 'Vary 값 복사' });
    await copy.focus();
    await page.keyboard.press('Enter');
    await expect(response.getByRole('status')).toHaveText('Vary 값 복사됨');
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe('Accept-Language');
    await expect(table.getByText('6ec87219'.repeat(13), { exact: true })).toBeVisible();
  });
}
test('header suggestions follow the theme, filter as typed and leave focus in the field', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?headerTable');
  await page.getByRole('tab', { name: /^Headers/ }).click();
  const name = page.getByRole('combobox', { name: '3행 이름' });
  const list = page.getByRole('listbox', { name: '3행 이름' });
  await name.click();
  await expect(list.getByRole('option')).toHaveCount(9);
  const colors = await list.evaluate((el) => {
    const probe = document.body.appendChild(document.createElement('div'));
    probe.style.background = 'var(--color-surface-panel)';
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [getComputedStyle(el).backgroundColor, expected];
  });
  expect(colors[0]).toBe(colors[1]);
  await name.press('Escape');
  await expect(list).toHaveCount(0);
  await name.pressSequentially('con');
  await expect(list.getByRole('option')).toHaveText(['Cache-Control', 'Content-Type']);
  await name.press('ArrowDown');
  await name.press('ArrowDown');
  await name.press('Enter');
  await expect(name).toHaveValue('Content-Type');
  await expect(name).toBeFocused();
  await expect(list).toHaveCount(0);
  const value = page.getByRole('combobox', { name: '3행 값' });
  await value.click();
  await page.getByRole('option', { name: 'text/plain' }).click();
  await expect(value).toHaveValue('text/plain');
  // A value without suggestions stays a plain field.
  await expect(page.getByRole('textbox', { name: '4행 값' })).toBeVisible();
});

test('bulk header edits keep duplicate metadata, report bad lines and cancel without changing the request', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/tests/ui/fixtures/api-request.html?headerTable');
  await page.getByRole('tab', { name: /^Headers/ }).click();
  await page.getByLabel('1행 사용').uncheck();
  await page.getByLabel('2행 이름').fill('Accept');
  const edit = page.getByRole('button', { name: '일괄 편집' });
  await edit.click();
  const area = page.getByRole('textbox', { name: '일괄 편집' });
  await expect(area).toBeFocused();
  await area.fill('invalid');
  await page.getByRole('button', { name: '표에 적용' }).click();
  await expect(area).toHaveAccessibleErrorMessage(/1행/);
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.getByLabel('1행 값')).toHaveValue('application/json');
  await expect(page.getByLabel('1행 사용')).not.toBeChecked();
  await edit.click();
  await page.evaluate(() =>
    navigator.clipboard.writeText('Accept: desktop\nAccept: application/json:alternate\nX-Empty:'),
  );
  await area.press('ControlOrMeta+a');
  await area.press('ControlOrMeta+v');
  await area.press('ControlOrMeta+Enter');
  await expect(page.getByLabel('1행 설명')).toHaveValue('호출 앱');
  await expect(page.getByLabel('2행 사용')).not.toBeChecked();
  await expect(page.getByLabel('2행 설명')).toHaveValue('JSON 응답');
  await expect(page.getByLabel('2행 값')).toHaveValue('application/json:alternate');
  await expect(page.getByLabel('3행 이름')).toHaveValue('X-Empty');
  await expect(page.getByLabel('3행 값')).toHaveValue('');
  await expect(page.getByRole('region', { name: '응답' }).locator('[data-status]')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Params', exact: true }).click();
  await edit.click();
  await area.fill('flag:\nnext: http://orders.test:8080/a\nflag: true');
  await page.getByRole('button', { name: '표에 적용' }).click();
  await expect(page.getByLabel('2행 값')).toHaveValue('http://orders.test:8080/a');
  await expect(page.getByLabel('3행 이름')).toHaveValue('flag');
  await expect(page.getByTestId('api-url').locator('.view-lines')).toContainText('flag=true');
});
