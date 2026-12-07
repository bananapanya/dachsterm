import { expect, test, type Locator } from '@playwright/test';

async function sizes(controls: Locator) {
  return controls.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { width, height, top } = node.getBoundingClientRect();
      return { width, height, top };
    }),
  );
}

test('Mock route actions and condition fields line up in the narrow workspace', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree&mock');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  await page.getByRole('treeitem', { name: '주문 응답 서버' }).click();
  await page.setViewportSize({ width: 500, height: 800 });
  const toggle = page.locator('[aria-controls="workspace-sidebar"]');
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
  const pane = page.locator('.api-mock-pane');
  const buttons = pane.locator('.api-mock-routes .form-actions button');
  await expect(buttons).toHaveCount(4);
  const actions = await sizes(buttons);
  expect(actions.every(({ top, height }) => top === actions[0].top && height === 28)).toBe(true);
  expect(actions.slice(1).every(({ width }) => width === 28)).toBe(true);
  await pane.getByRole('button', { name: '조건 추가' }).click();
  const condition = await sizes(pane.locator('.api-mock-condition :is(input, select, button)'));
  expect(condition).toHaveLength(4);
  expect(condition.every(({ top, height }) => top === condition[0].top && height === 28)).toBe(
    true,
  );
  expect(
    (await sizes(pane.locator('.api-mock-endpoint :is(input, select)'))).map((c) => c.height),
  ).toEqual([32, 32]);
});

test('disclosures remain clickable and certificate file controls share a row', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 800 });
  await page.goto('/tests/ui/fixtures/api-collections.html?tree');
  await page.getByRole('button', { name: '컬렉션 추가', exact: true }).click();
  await page.getByRole('menuitem', { name: '가져오기', exact: true }).click();
  await expect(page.getByRole('dialog').locator('summary').first()).toHaveCSS('height', '28px');

  await page.goto('/tests/ui/fixtures/api-request.html?extract');
  await page.getByRole('combobox', { name: '환경', exact: true }).selectOption('edit');
  const pane = page.locator('.api-variable-pane');
  await pane.locator('header select').selectOption('collection');
  await pane.locator('.api-variable-form > button').click();
  const dialog = page.getByRole('dialog');
  const add = dialog.getByRole('button', { name: '추가', exact: true });
  await add.click();
  const field = await sizes(dialog.locator('.api-file-field').first().locator('input, button'));
  expect(field).toHaveLength(2);
  expect(field[1]).toMatchObject({ height: 32, width: 32, top: field[0].top });
  expect((await sizes(add))[0].width).toBeLessThan(100);
});

test('load setup keeps request order and stages aligned as the workspace narrows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree&tabCatalog&loadSequence');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  await page
    .getByRole('treeitem', { name: 'Invoice', exact: true })
    .filter({ has: page.getByText('Load', { exact: true }) })
    .click();
  const pane = page.getByTestId('api-load-pane');
  const targets = pane.getByRole('region', { name: '대상과 요청 순서' });
  const curve = pane.getByRole('region', { name: '부하 곡선' });
  await expect(targets).toBeVisible();
  const toggle = page.locator('[aria-controls="workspace-sidebar"]');
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
  const wide = await Promise.all([targets.boundingBox(), curve.boundingBox()]);
  expect(wide[0]!.y).toBe(wide[1]!.y);
  expect(wide[1]!.x).toBeGreaterThan(wide[0]!.x + wide[0]!.width);

  const select = targets.getByRole('combobox', { name: '흐름에 요청 추가' });
  await select.selectOption('billing/invoice.req.json');
  await select.selectOption('receipt.req.json');
  const list = targets.getByRole('list', { name: '실행 순서' });
  await list.getByRole('button', { name: 'receipt.req.json 위로 이동' }).click();
  await expect(list.getByRole('listitem').first()).toContainText('receipt.req.json');
  await expect(list.getByRole('listitem').last()).toContainText('billing/invoice.req.json');

  const advanced = pane.locator('summary').filter({ hasText: '고급 설정' });
  const warmup = pane.getByRole('spinbutton', { name: '워밍업 (초)' });
  await expect(warmup).toBeHidden();
  await advanced.click();
  await warmup.fill('13');
  await advanced.click();
  await expect(warmup).toBeHidden();
  await advanced.click();
  await expect(warmup).toHaveValue('13');
  await advanced.click();

  await page.setViewportSize({ width: 500, height: 800 });
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
  const narrow = await Promise.all([targets.boundingBox(), curve.boundingBox()]);
  expect(narrow[0]!.x).toBe(narrow[1]!.x);
  expect(narrow[1]!.y).toBeGreaterThan(narrow[0]!.y + narrow[0]!.height);
  const stage = pane.locator('.api-load-stage').first();
  await expect(stage).toBeVisible();
  const controls = await sizes(stage.locator('input[type=number],button'));
  expect(controls).toHaveLength(3);
  expect(controls.every(({ top, height }) => top === controls[0].top && height === 32)).toBe(true);
  expect(controls[2].width).toBe(32);
  expect((await sizes(pane))[0].width).toBeGreaterThan(450);
});
