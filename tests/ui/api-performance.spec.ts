import { expect, test } from '@playwright/test';
test('mock routes can be reordered with a pointer or keyboard before saving', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-performance.html');
  const pattern = page.getByLabel('경로 패턴', { exact: true });
  await pattern.fill('/first');
  await page.getByRole('button', { name: '경로 추가' }).click();
  await pattern.fill('/second');
  const routes = page.getByRole('list', { name: '경로', exact: true });
  const rows = routes.getByRole('listitem');
  await rows.nth(1).locator('.api-mock-drag').dragTo(rows.nth(0));
  await expect(rows.nth(0)).toContainText('/second');
  await expect(pattern).toHaveValue('/second');
  await routes.getByRole('button', { name: 'GET /second 메뉴' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '아래로 이동' }).press('Enter');
  await expect(rows.nth(0)).toContainText('/first');
  await expect(pattern).toHaveValue('/second');
  expect(
    JSON.parse(await page.getByTestId('routes').innerText()).map((r: { path: string }) => r.path),
  ).toEqual(['/first', '/second']);
  await rows.nth(1).locator('.api-mock-row').press('Alt+ArrowUp');
  await expect(rows.nth(0).locator('.api-mock-row')).toBeFocused();
  await expect(rows.nth(0)).toContainText('/second');
  await rows.nth(0).locator('.api-mock-row').press('Delete');
  await expect(rows).toHaveCount(1);
  await expect(pattern).toHaveValue('/first');
});
test('a conditional mock response goes before the one for every other request', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-performance.html');
  const saved = async () => JSON.parse(await page.getByTestId('routes').innerText())[0].rules;
  const cases = page.getByRole('list', { name: '조건별 응답' });
  await expect(page.getByRole('combobox', { name: '상태 코드' })).toHaveValue('200');
  await expect(cases).toHaveCount(0);
  await page.getByRole('button', { name: '조건별 응답 추가' }).click();
  await page.getByRole('textbox', { name: '이름', exact: true }).fill('amount');
  await page.getByLabel('연산', { exact: true }).selectOption('gt');
  await page.getByLabel('기댓값').fill('100');
  await page.getByRole('button', { name: '순차 응답 추가' }).click();
  await page.getByRole('combobox', { name: '상태 코드' }).fill('503');
  await expect(cases.getByRole('listitem').first()).toContainText('쿼리 파라미터 amount > 100');
  await expect(cases.getByRole('listitem').last()).toContainText('그 외 모든 요청');
  let rules = await saved();
  expect(rules[0].conditions).toEqual([{ field: 'query.amount', op: 'gt', value: '100' }]);
  expect(rules[0].responses.map((r: { status: number }) => r.status)).toEqual([200, 503]);
  expect(rules[1].conditions).toBeUndefined();

  await page.getByRole('button', { name: '헤더', exact: true }).click();
  await page.getByRole('combobox', { name: '1행 이름' }).fill('Retry-After');
  await page.getByRole('textbox', { name: '1행 값' }).fill('30');
  rules = await saved();
  expect(rules[0].responses[1].headers).toEqual({
    'content-type': 'application/json',
    'Retry-After': '30',
  });
  await cases.getByRole('listitem').first().locator('.api-mock-row').press('Alt+ArrowDown');
  await expect(cases).toContainText('위의 응답이 모든 요청을 받아 쓰이지 않습니다.');
});
test('server results chart and error rate describe the completed HTTP samples', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/tests/ui/fixtures/server-measurement.html');
  await expect(page.getByRole('region', { name: '선택한 요청' })).toContainText(
    'example.test/orders',
  );
  await page.getByRole('spinbutton', { name: '요청 수', exact: true }).fill('6');
  await expect(page.getByRole('button', { name: '동시 요청', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('총 6건을 최대 2건까지 동시에 진행합니다.')).toBeVisible();
  await page.getByRole('button', { name: '직렬과 비교', exact: true }).click();
  await expect(
    page.getByText(
      '총 6건 중 먼저 3건을 하나씩 보냅니다. 이어서 3건을 최대 2건까지 동시에 진행합니다.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: '실행', exact: true }).click();
  const results = page.getByRole('region', { name: '측정 결과' });
  await expect(results.getByRole('status')).toHaveText('완료');
  await expect(results.getByRole('progressbar', { name: '완료 요청' })).toHaveAttribute(
    'value',
    '6',
  );
  await expect(results.getByRole('img', { name: /요청 6건의 소요 시간/ })).toBeVisible();
  const serial = results.getByRole('region', { name: '직렬 기준' }),
    parallel = results.getByRole('region', { name: '동시 요청' });
  await expect(serial).toContainText('완료 3/3건 · 응답 시간 표본 3건');
  await expect(serial.getByRole('definition').filter({ hasText: '1건 (33.33%)' })).toBeVisible();
  await expect(serial).toContainText('500 × 1');
  await expect(parallel).toContainText('200 × 3');
  await expect(
    results.getByText('응답 시간 중앙값 차이(동시 − 직렬) 5 ms · 직렬 3건, 동시 3건'),
  ).toBeVisible();
  await expect(parallel.getByText('관측된 최대 동시 요청 수')).toBeVisible();
  await expect(results.getByRole('row', { name: /요청 3 상세 직렬 기준 500 86 ms/ })).toBeVisible();
  await expect(results.getByText('응답 시간 p95', { exact: true }).locator('+ dd')).toHaveText('—');
  await expect(results.getByText(/p95는 완전한 HTTP 응답이 20건/)).toBeVisible();
  const pane = page.getByTestId('api-server-measure');
  expect(await pane.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(360);
});

test('server measurement shows progress while waiting and can be stopped from the keyboard', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/server-measurement.html?slow');
  await expect(page.getByRole('region', { name: '선택한 요청' })).toContainText(
    'example.test/orders',
  );
  await page.getByRole('button', { name: '실행', exact: true }).press('Enter');
  const results = page.getByRole('region', { name: '측정 결과' });
  await expect(results.getByRole('status')).toHaveText('실행 중');
  await expect(results.getByRole('progressbar')).toHaveAttribute('value', '1');
  await expect(results.getByText(/경과 [1-9.\d]+초/)).toBeVisible();
  await page.getByRole('button', { name: '중단', exact: true }).press('Enter');
  await expect(results.getByRole('status')).toHaveText('중단');
  await expect(page.getByRole('button', { name: '실행', exact: true })).toBeEnabled();
  await expect(results.getByRole('progressbar')).not.toHaveAttribute('value', '12');
});

test('single HTTP sample shows its status and duration and enforces numeric slot boundaries', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/server-measurement.html');
  await expect(page.getByRole('region', { name: '선택한 요청' })).toContainText(
    'example.test/orders',
  );
  const count = page.getByRole('spinbutton', { name: '요청 수', exact: true }),
    slots = page.getByRole('spinbutton', { name: '동시 요청 수', exact: true });
  const start = page.getByRole('button', { name: '실행', exact: true });
  await count.fill('1');
  for (const value of ['', '0', '33', '1.5']) {
    await slots.fill(value);
    await expect(start).toBeDisabled();
  }
  await slots.fill('32');
  await expect(page.getByText('요청 1건을 보냅니다.')).toBeVisible();
  await start.click();
  const result = page.getByRole('region', { name: '측정 결과' });
  await expect(result.getByRole('cell', { name: '200', exact: true })).toBeVisible();
  await expect(result.getByRole('cell', { name: '22 ms' })).toBeVisible();
  await expect(result.locator('.api-measure-charts figure')).toHaveCount(6);
  await expect(result.getByText('처리량', { exact: true }).locator('+ dd')).toHaveText('—');
  await expect(result.getByText('응답 시간 p50', { exact: true }).locator('+ dd')).toHaveText(
    '22 ms',
  );
  await expect(result.getByText('응답 시간 p95', { exact: true }).locator('+ dd')).toHaveText('—');
});

test('the plan uses one request budget and millisecond start intervals, and keeps completed results at the deadline', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/server-measurement.html?deadline');
  const start = page.getByRole('button', { name: '실행', exact: true });
  const count = page.getByRole('spinbutton', { name: '요청 수', exact: true });
  const slots = page.getByRole('spinbutton', { name: '동시 요청 수', exact: true });
  const interval = page.getByRole('spinbutton', { name: '전송 시작 간격 (초)' });
  await expect(interval).toHaveValue('0');
  await count.fill('601');
  await expect(start).toBeDisabled();
  await count.fill('600');
  await slots.fill('32');
  await page.getByRole('button', { name: '직렬과 비교', exact: true }).click();
  await expect(page.getByText(/먼저 300건을 하나씩.+300건을 최대 32건/)).toBeVisible();
  for (const value of ['-1', '60.001', '0.0001']) {
    await interval.fill(value);
    await expect(start).toBeDisabled();
  }
  await interval.fill('60');
  await expect(start).toBeEnabled();
  await interval.fill('1.001');
  await expect(page.getByText(/직전 요청을 시작한 뒤 1.001초/)).toBeVisible();
  await page.getByRole('button', { name: '동시 요청', exact: true }).click();
  await expect(page.getByText('총 600건을 최대 32건까지 동시에 진행합니다.')).toBeVisible();
  await start.click();
  await expect(page.getByRole('status')).toHaveText('시간 제한 도달');
  await expect(page.getByText('10분 동안 완료한 2/600건의 결과입니다.')).toBeVisible();
  await expect(
    page.getByRole('table', { name: '요청별 측정 결과' }).locator('tbody tr'),
  ).toHaveCount(2);
  expect(await page.evaluate(() => Reflect.get(window, 'measurementIntervalMs'))).toBe(1001);
});

test('p95 becomes available after twenty complete HTTP responses, including HTTP errors', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/server-measurement.html?twenty');
  await page.getByRole('spinbutton', { name: '요청 수', exact: true }).fill('20');
  await page.getByRole('button', { name: '실행', exact: true }).click();
  const result = page.getByRole('region', { name: '측정 결과' });
  const p95 = result.getByText('응답 시간 p95', { exact: true });
  await expect(p95.locator('+ dd')).toHaveText('—');
  await expect(result.getByRole('status')).toHaveText('완료');
  await expect(p95.locator('+ dd')).toHaveText('122 ms');
  await expect(p95.locator('..')).toContainText('완전한 HTTP 응답 20건');
});

for (const width of [360, 1200]) {
  test(`measurement opens results immediately and inspects the selected HTTP exchange at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/tests/ui/fixtures/server-measurement.html?details');
    const pane = page.getByTestId('api-server-measure');
    await pane.getByRole('spinbutton', { name: '요청 수', exact: true }).fill('6');
    await pane.getByRole('button', { name: '실행', exact: true }).press('Enter');
    const resultTab = pane.getByRole('tab', { name: '대시보드' });
    await expect(resultTab).toBeFocused();
    const results = pane.getByRole('region', { name: '측정 결과' });
    await expect(results.locator('.api-measure-charts figure')).toHaveCount(6);
    await expect(results.getByRole('status')).toHaveText('완료');
    await expect(results.getByText('오류율', { exact: true }).locator('+ dd')).toHaveText('33.33%');
    await expect(results.getByText('처리량', { exact: true }).locator('+ dd')).toHaveText(
      '6.67 건/초',
    );
    // Request 2 completed first. Selection follows the request number as results are inserted.
    const selected = (i: number) =>
      results.getByRole('region', { name: '요청 ' + i + ' 상세', exact: true });
    const rowButton = (i: number) =>
      results.getByRole('button', { name: '요청 ' + i + ' 상세', exact: true });
    await expect(selected(2)).toContainText('"request": 2');
    await selected(2)
      .getByText(/응답 헤더 \(/)
      .click();
    await expect(selected(2)).toContainText('X-Sample');
    await expect(selected(2)).toContainText('••••');
    await expect(results).not.toContainText('fixture-secret');
    await selected(2).getByRole('button', { name: '본문 서식' }).press('Enter');
    await expect(selected(2).locator('pre')).toHaveText('{"request":2}');
    await rowButton(2).press('ArrowDown');
    await expect(selected(3)).toContainText('HTTP 500');
    await rowButton(3).press('ArrowDown');
    await expect(selected(4)).toContainText('Connection closed');
    await expect(selected(4)).toContainText('수신한 응답 정보가 없습니다.');
    await rowButton(5).click();
    await expect(selected(5)).toContainText('Base64');
    await expect(selected(5).locator('pre')).toHaveText('AQID');
    await rowButton(5).press('End');
    await expect(selected(6)).toContainText(/앞 16 KiB/);
    await selected(6)
      .getByText(/응답 헤더 \(/)
      .click();
    await expect(selected(6)).toContainText('헤더 일부만 표시합니다.');
    await resultTab.press('Home');
    await expect(pane.getByRole('spinbutton', { name: '요청 수', exact: true })).toHaveValue('6');
    await pane.getByRole('tab', { name: '설정', exact: true }).press('ArrowRight');
    await expect(selected(6)).toBeVisible();
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test('real HTTP history compares saved summaries and opens the selected traces on demand', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/tests/ui/fixtures/server-measurement.html?history');
  const pane = page.getByTestId('api-server-measure');
  const history = pane.getByRole('tab', { name: '실행 기록' });
  await expect(pane.getByRole('tab')).toHaveCount(3);
  await history.click();
  const table = pane.getByRole('table', { name: '실행 기록', exact: true });
  const rows = table.getByRole('checkbox');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toBeChecked();
  await expect(table).toContainText('GET https://service-1.example.test');
  await expect(pane.getByRole('region', { name: '측정 결과', exact: true })).toHaveCount(0);
  await pane.getByRole('button', { name: '기준선으로 지정' }).click();
  await rows.first().uncheck();
  await rows.nth(1).check();
  await pane.getByRole('button', { name: '기준선과 비교' }).click();
  await rows.nth(2).check();
  await expect(rows.nth(3)).toBeDisabled();
  const comparison = pane.getByRole('table', { name: '선택한 실행 비교' });
  await expect(comparison.getByRole('row', { name: /p95/i })).toContainText('+100%');
  expect(await page.evaluate(() => Reflect.get(window, 'measurementHistoryReads'))).toEqual([]);
  expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await pane.getByRole('button', { name: '대시보드에서 비교' }).press('Enter');
  await expect(pane.getByRole('tab', { name: '대시보드' })).toBeFocused();
  const report = pane.getByRole('region', { name: '측정 결과', exact: true });
  await expect(report).toContainText('POST https://service-2.example.test');
  await expect(report.locator('.api-measure-charts figure')).toHaveCount(6);
  await expect(report.locator('.api-measure-overlays polyline')).toHaveCount(2);
  await expect(report.getByText('기록에는 응답 본문과 헤더를 보관하지 않습니다.')).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, 'measurementHistoryReads'))).toEqual([
    'saved-1',
    'saved-0',
    'saved-2',
  ]);
  await pane.getByRole('button', { name: '실행 기록으로 돌아가기' }).click();
  await expect(history).toBeFocused();
  await expect(rows.first()).toBeChecked();
  await expect(rows.nth(1)).toBeChecked();
  await expect(rows.nth(2)).toBeChecked();
  await page.reload();
  await history.click();
  await expect(pane.getByRole('button', { name: '기준선 해제' })).toBeVisible();
});

test('viewing a past HTTP run preserves the current run, its response, and the selected tab', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/server-measurement.html?history&hold&details');
  const pane = page.getByTestId('api-server-measure');
  await pane.getByRole('spinbutton', { name: '요청 수', exact: true }).fill('1');
  await pane.getByRole('button', { name: '실행', exact: true }).click();
  await expect(pane.getByRole('status')).toHaveText('실행 중');
  await pane.getByRole('tab', { name: '실행 기록' }).click();
  await pane.getByRole('button', { name: '대시보드에서 보기' }).click();
  const report = pane.getByRole('region', { name: '측정 결과' });
  await expect(report).toContainText('https://service-1.example.test');
  await pane.getByRole('button', { name: '현재 실행 보기' }).click();
  await expect(pane.getByRole('status')).toHaveText('실행 중');
  await pane.getByRole('tab', { name: '실행 기록' }).click();
  await pane.getByRole('button', { name: '대시보드에서 보기' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-finish-http')));
  await expect(pane.getByRole('button', { name: '이번 실행 결과 보기' })).toBeVisible();
  await expect(report).toContainText('https://service-1.example.test');
  await pane.getByRole('button', { name: '이번 실행 결과 보기' }).click();
  await expect(report).toContainText('https://example.test/orders');
  await expect(report.locator('pre')).toContainText(/"request":\s*2/);
});
