import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CheckRule } from '../../src/features/api/request/model';

const fixture = '/tests/ui/fixtures/api-request.html';
const rules = (page: Page) => page.locator('.api-check-rules');
const rows = (page: Page) => rules(page).locator('.api-check-rule');
const httpChecks = (page: Page) => page.getByRole('tab', { name: '검증', exact: true });
const add = (page: Page, target: string) =>
  rules(page).getByRole('combobox', { name: '규칙 추가' }).selectOption(target);
const send = (page: Page) => page.getByRole('button', { name: '보내기', exact: true }).click();
const resultTable = (scope: Locator) => scope.getByRole('table', { name: '규칙별 결과' });

async function lastChecks(page: Page, command: string) {
  return page.evaluate((name) => {
    type Call = {
      command: string;
      args: {
        request?: { checks?: CheckRule[] };
        document?: { checks?: CheckRule[] };
        checks?: CheckRule[];
      };
    };
    const fixture = (window as unknown as { requestFixture: { calls: Call[] } }).requestFixture;
    const args = fixture.calls.filter((call) => call.command === name).at(-1)?.args;
    return args && (args.checks ?? args.request?.checks ?? args.document?.checks ?? []);
  }, command);
}

test('HTTP sends the edited rules, opens their results, filters failures, then replaces the previous result', async ({
  page,
}) => {
  await page.goto(fixture + '?checkReview&extract');
  await httpChecks(page).click();
  await expect(rows(page)).toHaveCount(0);
  await rules(page).getByRole('button', { name: '200 OK' }).press('Enter');
  const status = rows(page).nth(0);
  await status.getByRole('button', { name: '이름 지정' }).click();
  await status.getByLabel('이름', { exact: true }).fill('Orders');
  await add(page, 'time');
  const time = rows(page).nth(1);
  await time.getByLabel('비교 방식').selectOption('lt');
  await time.getByLabel('기대값').fill('2');
  await time.getByRole('button', { name: '이름 지정' }).click();
  await time.getByLabel('이름', { exact: true }).fill('Orders');
  const document = [
    { label: 'Orders', target: 'status', op: 'eq', expected: '200', selector: '' },
    { label: 'Orders', target: 'time', op: 'lt', expected: '2', selector: '' },
  ];
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(() => lastChecks(page, 'api_request_save')).toEqual(document);
  await send(page);
  await expect.poll(() => lastChecks(page, 'api_send')).toEqual(document);
  const response = page.getByRole('region', { name: '응답', exact: true });
  const results = response.getByRole('region', { name: '검증 결과', exact: true });
  const table = resultTable(results);
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.locator('tbody tr').first()).toContainText('통과');
  const failed = table.locator('tbody tr').nth(1);
  await expect(failed).toContainText('실패');
  await expect(failed).toContainText('5');
  await expect(response).toContainText('$.missing');
  await expect(table).not.toContainText('$.missing');
  const filter = results.getByRole('button', { name: '실패만 보기' });
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tbody tr')).toContainText('실패');
  await time.getByLabel('기대값').fill('9');
  await send(page);
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.locator('tbody tr').nth(1)).toContainText('통과');
  await expect(filter).toHaveCount(0);
});

test('response tree reuses a saved matching rule, keeps its custom name and opens the editor again', async ({
  page,
}) => {
  await page.goto(fixture + '?response=orders');
  await send(page);
  const response = page.getByRole('region', { name: '응답', exact: true });
  await response.getByRole('button', { name: '트리', exact: true }).click();
  const leaf = response.getByRole('treeitem').filter({ hasText: 'ORD-17' });
  await expect(leaf).toHaveCount(1);
  const addFromTree = async () => {
    await leaf.press('Shift+F10');
    await page.getByRole('menuitem', { name: '검증에 추가' }).click();
    await expect(httpChecks(page)).toHaveAttribute('aria-selected', 'true');
  };
  await addFromTree();
  const row = rows(page);
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: '이름 지정' }).click();
  await row.getByLabel('이름', { exact: true }).fill('Order ID');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(() => lastChecks(page, 'api_request_save'))
    .toEqual([
      { label: 'Order ID', target: 'jsonPath', selector: '$[0].id', op: 'eq', expected: 'ORD-17' },
    ]);
  await page.getByRole('tab', { name: 'Params', exact: true }).click();
  await addFromTree();
  await expect(row).toHaveCount(1);
  await expect(row.getByLabel('이름', { exact: true })).toHaveValue('Order ID');
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'false');
});

test('schema availability follows the request and extraction settings stay on their own TCP tab', async ({
  page,
}) => {
  for (const [suffix, available] of [
    ['', false],
    ['?checkSchemas', true],
  ] as const) {
    await page.goto(fixture + suffix);
    await httpChecks(page).click();
    const select = rules(page).getByRole('combobox', { name: '규칙 추가' });
    await expect(select.locator('option[value="hex"]')).toHaveCount(0);
    await expect(select.locator('option[value="schema"]')).toHaveCount(available ? 1 : 0);
    if (available) {
      await select.selectOption('schema');
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).getByLabel('비교 방식')).toHaveCount(0);
      await expect(rows(page).getByLabel('기대값')).toHaveCount(0);
      await send(page);
      await expect
        .poll(() => lastChecks(page, 'api_send'))
        .toEqual([{ target: 'schema', label: '', selector: '', op: 'eq', expected: '' }]);
    }
  }
  await page.goto(fixture + '?tcp&tcpWorkbench');
  const tcp = page.locator('.tcp-pane');
  await tcp.getByRole('button', { name: '검증', exact: true }).click();
  await expect(
    rules(page).getByRole('combobox', { name: '규칙 추가' }).locator('option[value="status"]'),
  ).toHaveCount(0);
  await expect(tcp.getByRole('table', { name: '응답 추출' })).toHaveCount(0);
  await tcp.getByRole('button', { name: '변수·추출', exact: true }).click();
  await expect(tcp.getByRole('table', { name: '응답 추출' })).toBeVisible();
  await expect(rules(page)).toHaveCount(0);
});

test('TCP stores the rule for each received frame, navigates old and latest results and keeps TX out', async ({
  page,
}) => {
  await page.goto(fixture + '?tcp&tcpWorkbench&checkReview');
  const tcp = page.locator('.tcp-pane');
  const tab = (name: string) => tcp.getByRole('button', { name, exact: true });
  await tab('검증').click();
  const results = tcp.getByRole('region', { name: '응답 검증 결과' });
  await expect(resultTable(results)).toHaveCount(0);
  await add(page, 'hex');
  const hex = rows(page).first();
  await hex.getByLabel('이름 또는 경로').fill('0:4');
  await hex.getByLabel('기대값').fill('504F4E47');
  await results.getByRole('button', { name: '메시지 작성' }).click();
  await tab('연결').click();
  const composer = tcp.locator('.tcp-composer');
  await composer.getByLabel('보낼 내용').fill('PING');
  await composer.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(tcp.locator('.tcp-log')).toContainText('PONG');
  await tab('검증').click();
  await expect(results).toContainText('응답 #2');
  await expect(resultTable(results)).toContainText('통과');
  await hex.getByRole('button', { expanded: false }).click();
  await hex.getByLabel('기대값').fill('00000000');
  await expect(resultTable(results)).toContainText('통과');
  await tab('메시지').click();
  await composer.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(tcp.locator('.tcp-traffic-entry')).toHaveCount(4);
  await tab('검증').click();
  await expect(results).toContainText('응답 #4');
  await expect(resultTable(results)).toContainText('실패');
  await expect(resultTable(results)).toContainText('504F4E47');
  const sizeShortcut = rules(page).getByRole('button', {
    name: '응답 크기 · 4 바이트',
    exact: true,
  });
  await sizeShortcut.click();
  await sizeShortcut.click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(1).getByLabel('기대값')).toHaveValue('4');
  await results.getByRole('button', { name: '이전 응답' }).press('Enter');
  await expect(results).toContainText('응답 #2');
  await expect(resultTable(results)).toContainText('통과');
  await results.getByRole('button', { name: '다음 응답' }).press('Enter');
  await expect(results).toContainText('응답 #4');
  await expect
    .poll(() => lastChecks(page, 'api_tcp_write'))
    .toEqual([{ target: 'hex', label: '', selector: '0:4', op: 'eq', expected: '00000000' }]);
  await rows(page).nth(1).getByRole('button', { name: '삭제' }).click();
  await rows(page).nth(0).getByRole('button', { name: '삭제' }).click();
  await tab('메시지').click();
  await composer.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(tcp.locator('.tcp-traffic-entry')).toHaveCount(6);
  await tab('검증').click();
  await expect.poll(() => lastChecks(page, 'api_tcp_write')).toEqual([]);
  await expect(results).toContainText('응답 #4');
  await expect(results.getByRole('button', { name: '다음 응답' })).toBeDisabled();
});

test('historical verdicts show missing, empty and masked values without treating extraction as a rule failure', async ({
  page,
}) => {
  await page.goto(fixture + '?checkHistory');
  await send(page);
  const response = page.getByRole('region', { name: '응답', exact: true });
  await response.getByRole('button', { name: '검증 결과', exact: true }).click();
  const result = response.getByRole('region', { name: '검증 결과', exact: true });
  const table = resultTable(result);
  await expect(table.locator('tbody tr')).toHaveCount(4);
  const old = table.locator('tbody tr').filter({ hasText: 'Legacy check' });
  await expect(old).toContainText('통과');
  await expect(old.locator('td[data-value="true"] .api-verdict-value')).toHaveCount(0);
  const missing = table.locator('tbody tr').filter({ hasText: 'No optional header' });
  const empty = table.locator('tbody tr').filter({ hasText: 'Empty value' });
  const masked = table.locator('tbody tr').filter({ hasText: 'Private response' });
  await expect(empty.locator('td[data-value="true"] .api-verdict-value')).toHaveCount(2);
  await expect(empty.locator('td[data-value="true"] .api-verdict-value')).toHaveText([
    '빈 문자열',
    '빈 문자열',
  ]);
  await expect(missing.locator('td[data-value="true"] .api-verdict-value')).toHaveText('값 없음');
  await expect(masked.locator('td[data-value="true"] .api-verdict-value')).toHaveText([
    '••••',
    '••••',
  ]);
  await expect(response).toContainText('receiptId');
  await expect(table).not.toContainText('receiptId');
  await result.getByRole('button', { name: '실패만 보기' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(masked).toContainText('실패');
});

test('the last HTTP status creates one editable preset and the range remains a distinct rule', async ({
  page,
}) => {
  await page.goto(fixture + '?created');
  await send(page);
  await expect(page.locator('.api-response-summary')).toContainText('201 Created');
  await httpChecks(page).click();
  const exact = rules(page).getByRole('button', { name: 'HTTP 201', exact: true });
  const range = rules(page).getByRole('button', { name: '2xx 성공', exact: true });
  await exact.click();
  await range.click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0).getByRole('button', { expanded: false })).toBeVisible();
  await expect(rows(page).nth(1).getByLabel('기대값')).toHaveValue('200..299');
  await exact.press('Enter');
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0).getByLabel('기대값')).toHaveValue('201');
  await expect(rows(page).nth(1).getByRole('button', { expanded: false })).toBeVisible();
  await send(page);
  await expect
    .poll(() => lastChecks(page, 'api_send'))
    .toEqual([
      { target: 'status', label: '', selector: '', op: 'eq', expected: '201' },
      { target: 'status', label: '', selector: '', op: 'range', expected: '200..299' },
    ]);
});

test('sending on a narrow checks tab reveals the selected response tab without moving keyboard focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.addInitScript(() => localStorage.setItem('dachsterm.locale', 'en'));
  await page.goto(fixture + '?checkReview');
  await page.getByRole('tab', { name: 'Checks', exact: true }).click();
  await rules(page).getByRole('button', { name: '200 OK' }).press('Enter');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await send.press('Enter');
  const response = page.getByRole('region', { name: 'Response', exact: true });
  const resultTab = response.getByRole('button', { name: 'Check results', exact: true });
  const nav = response.getByRole('navigation', { name: 'Response', exact: true });
  await expect(resultTab).toHaveAttribute('aria-pressed', 'true');
  await expect(response.getByRole('table', { name: 'Rule results' })).toContainText('Passed');
  await expect
    .poll(async () => {
      const tabBox = await resultTab.boundingBox(),
        navBox = await nav.boundingBox();
      return Boolean(
        tabBox &&
        navBox &&
        tabBox.x >= navBox.x - 1 &&
        tabBox.x + tabBox.width <= navBox.x + navBox.width + 1,
      );
    })
    .toBe(true);
  await expect(send).toBeFocused();
});

test('sending from an empty check editor opens the empty result and a resend replaces prior verdicts', async ({
  page,
}) => {
  await page.goto(fixture + '?checkReview');
  await httpChecks(page).click();
  await send(page);
  const response = page.getByRole('region', { name: '응답', exact: true });
  const resultTab = response.getByRole('button', { name: '검증 결과', exact: true });
  const results = response.getByRole('region', { name: '검증 결과', exact: true });
  await expect(resultTab).toHaveAttribute('aria-pressed', 'true');
  await expect(results).toContainText('이번 응답에서 실행한 검증 규칙이 없습니다.');
  await expect(resultTable(results)).toHaveCount(0);
  await rules(page).getByRole('button', { name: '200 OK' }).click();
  await send(page);
  await expect(resultTable(results).locator('tbody tr')).toHaveCount(1);
  await rows(page).getByRole('button', { name: '삭제' }).click();
  await send(page);
  await expect(resultTab).toHaveAttribute('aria-pressed', 'true');
  await expect(resultTable(results)).toHaveCount(0);
  await expect(results).toContainText('이번 응답에서 실행한 검증 규칙이 없습니다.');
});

test('selector suggestions use observed HTTP header names and the selected TCP receive layout', async ({
  page,
}) => {
  await page.goto(fixture + '?headerTable');
  await send(page);
  await expect(page.locator('.api-response-summary')).toContainText('200 OK');
  await httpChecks(page).click();
  await add(page, 'header');
  const selector = rows(page).getByLabel('이름 또는 경로');
  const suggestions = () =>
    selector.evaluate((input: HTMLInputElement) =>
      Array.from(input.list?.options ?? [], (o) => o.value),
    );
  expect(await suggestions()).toEqual(['content-type', 'cache-control', 'vary', 'x-request-id']);
  await selector.fill('X-Custom-Header');
  await send(page);
  await expect
    .poll(() => lastChecks(page, 'api_send'))
    .toEqual([
      { label: '', target: 'header', selector: 'X-Custom-Header', op: 'exists', expected: '' },
    ]);
  await page.goto(fixture + '?tcp&tcpWorkbench');
  const tcp = page.locator('.tcp-pane');
  await tcp.getByRole('button', { name: '연결 설정', exact: true }).click();
  await tcp.getByLabel('받을 전문 레이아웃').selectOption('OrderOut');
  await tcp.getByRole('button', { name: '검증', exact: true }).click();
  await add(page, 'field');
  expect(await suggestions()).toEqual(['account', 'qty']);
  await selector.fill('qty');
  await tcp.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(() => lastChecks(page, 'api_request_save'))
    .toEqual([{ label: '', target: 'field', selector: 'qty', op: 'exists', expected: '' }]);
});

test('a deferred add-rule focus keeps typing in the field the user has since selected', async ({
  page,
}) => {
  await page.goto(fixture + '?tcp&tcpWorkbench');
  await page.getByRole('button', { name: '검증', exact: true }).click();
  const picker = rules(page).getByRole('combobox', { name: '규칙 추가' });
  await picker.focus();
  // A busy WebView can commit the input and accept keyboard events before the
  // next paint. Deliver that frame only after the user has started typing.
  await page.evaluate(() => {
    const request = window.requestAnimationFrame;
    const pending: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => pending.push(callback);
    window.addEventListener(
      'fixture-continue-frame',
      () => {
        window.requestAnimationFrame = request;
        for (const callback of pending) callback(performance.now());
      },
      { once: true },
    );
  });
  await picker.selectOption('hex');
  const row = rows(page);
  const selector = row.getByLabel('이름 또는 경로');
  await selector.fill('0:2');
  const expected = row.getByLabel('기대값');
  await expected.focus();
  await page.keyboard.type('50');
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-continue-frame')));
  await page.keyboard.type('4F');
  await expect(expected).toHaveValue('504F');
  await expect(expected).toBeFocused();
  await expect(selector).toHaveValue('0:2');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(() => lastChecks(page, 'api_request_save'))
    .toEqual([{ target: 'hex', selector: '0:2', op: 'eq', expected: '504F', label: '' }]);
});
