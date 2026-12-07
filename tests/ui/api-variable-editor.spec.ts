import { expect, test, type Page } from '@playwright/test';
import type { RequestData } from '../../src/features/api/request/model';

type RequestCalls = {
  requestFixture: {
    calls: { command: string; args: { request?: RequestData; document?: RequestData } }[];
  };
};
const varsTable = (page: Page) => page.getByRole('table', { name: '요청 변수', exact: true });
const extractTable = (page: Page) => page.getByRole('table', { name: '응답 추출', exact: true });
const varsTab = (page: Page) => page.getByRole('tab', { name: /변수·추출/ });
const payload = (page: Page, kind: 'api_send' | 'api_request_save') =>
  page.evaluate((command) => {
    const args = (window as unknown as RequestCalls).requestFixture.calls
      .filter((c) => c.command === command)
      .at(-1)?.args;
    return command === 'api_send' ? args?.request : args?.document;
  }, kind);

for (const width of [360, 1500]) {
  test(`both rule tables accept direct input at ${width}px and the blank actions stay hidden`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/tests/ui/fixtures/api-request.html');
    await varsTab(page).click();
    const panel = page.locator('.api-request-fields');
    await expect(panel.getByRole('table')).toHaveCount(2);
    const bindings = varsTable(page),
      extracts = extractTable(page);
    for (const table of [bindings, extracts]) {
      await expect(table.locator('tbody tr')).toHaveCount(1);
      await expect(table.getByRole('button', { name: /삭제/ })).toHaveCount(0);
    }
    await bindings.getByLabel('1행 값').fill('draft');
    await bindings.getByLabel('1행 적용 시점').selectOption('preRequest');
    const first = extracts.locator('tbody tr').first();
    await first.getByLabel('변수 이름', { exact: true }).fill('id');
    await first.getByLabel('출처').selectOption('jsonPath');
    await page.getByRole('tab', { name: 'Body', exact: true }).click();
    await varsTab(page).click();
    await expect(bindings.getByLabel('1행 값')).toHaveValue('draft');
    await expect(bindings.getByLabel('1행 적용 시점')).toHaveValue('preRequest');
    await expect(first.getByLabel('변수 이름', { exact: true })).toHaveValue('id');
    await expect(first.getByLabel('출처')).toHaveValue('jsonPath');
    await page.getByRole('button', { name: '보내기', exact: true }).click();
    await expect.poll(() => payload(page, 'api_send')).toBeDefined();
    const sent = await payload(page, 'api_send');
    expect(sent?.variables ?? []).toEqual([]);
    expect(sent?.preRequest ?? []).toEqual([]);
    expect(sent?.extract ?? []).toEqual([]);
    const bounds = await panel.evaluate((el) => ({
      scroll: el.scrollWidth,
      width: el.clientWidth,
    }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width + 1);
  });
}

test('moving a saved binding changes only its phase and the saved and sent rules agree', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?variableRows');
  await varsTab(page).click();
  const table = varsTable(page);
  await expect(table.getByLabel('1행 설명')).toHaveValue('request');
  await expect(table.getByLabel('2행 사용')).not.toBeChecked();
  await table.getByLabel('1행 적용 시점').selectOption('preRequest');
  await table.getByLabel('2행 적용 시점').selectOption('variables');
  const first = extractTable(page).locator('tbody tr').first();
  await first.getByLabel('출처').selectOption('header');
  await first.getByLabel('변수 이름', { exact: true }).fill('received');
  await first.getByLabel('추출 식').fill('X-Request-Id');
  await first.getByLabel('저장 범위').selectOption('environment');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await page.getByRole('button', { name: '저장', exact: true }).click();
  for (const cmd of ['api_request_save', 'api_send'] as const) {
    await expect.poll(() => payload(page, cmd)).toBeDefined();
    const doc = await payload(page, cmd);
    expect(doc?.variables).toEqual([{ name: 'nonce', value: 'v2', enabled: false }]);
    expect(doc?.preRequest).toEqual([{ name: 'token', value: 'v1', description: 'request' }]);
    expect(doc?.extract).toEqual([
      { source: 'header', expression: 'X-Request-Id', name: 'received', scope: 'environment' },
    ]);
  }
});

test('TCP keeps unfinished extraction when switching panels and saves a TCP source', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?tcp');
  const tcp = page.locator('.tcp-pane');
  const variables = tcp.getByRole('button', { name: '변수·추출', exact: true });
  await variables.click();
  const row = extractTable(page).locator('tbody tr').first();
  await expect(row.getByLabel('출처').locator('option')).toHaveCount(4);
  expect(
    await row
      .getByLabel('출처')
      .locator('option')
      .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).sort()),
  ).toEqual(['', 'field', 'hex', 'regex']);
  await row.getByLabel('출처').selectOption('hex');
  await row.getByLabel('추출 식').fill('0:4');
  await tcp.getByRole('button', { name: '연결 설정', exact: true }).click();
  await variables.click();
  await expect(row.getByLabel('추출 식')).toHaveValue('0:4');
  await row.getByLabel('변수 이름', { exact: true }).fill('leadingBytes');
  await tcp.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(async () => (await payload(page, 'api_request_save'))?.extract)
    .toEqual([{ source: 'hex', expression: '0:4', name: 'leadingBytes', scope: 'runtime' }]);
});
