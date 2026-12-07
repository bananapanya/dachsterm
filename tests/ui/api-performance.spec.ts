import { expect, test } from '@playwright/test';
test('mock routes can be reordered with a pointer or keyboard before saving', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-performance.html');
  const pattern = page.getByLabel('경로 패턴', { exact: true });
  await pattern.fill('/first');
  await page.getByRole('button', { name: '라우트 추가' }).click();
  await pattern.fill('/second');
  const routes = page.getByRole('group', { name: '라우트', exact: true });
  const rows = routes.getByRole('listitem');
  await rows.nth(1).locator('.api-mock-drag').dragTo(rows.nth(0));
  await expect(rows.nth(0)).toContainText('/second');
  await expect(pattern).toHaveValue('/second');
  await routes.getByRole('button', { name: '라우트 아래로' }).focus();
  await page.keyboard.press('Enter');
  await expect(rows.nth(0)).toContainText('/first');
  await expect(pattern).toHaveValue('/second');
  expect(
    JSON.parse(await page.getByTestId('routes').innerText()).map((r: { path: string }) => r.path),
  ).toEqual(['/first', '/second']);
});
test('mock condition and sequential replies can be edited and reprioritized', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-performance.html');
  await page.getByRole('button', { name: '조건 추가' }).click();
  await page.getByLabel('비교할 필드').fill('query.amount');
  await page.getByLabel('연산', { exact: true }).selectOption('gt');
  await page.getByLabel('기댓값').fill('100');
  await page.getByRole('button', { name: '순차 응답 추가' }).click();
  await page.getByLabel('상태 코드').nth(1).fill('503');
  await page.getByRole('button', { name: '규칙 추가' }).click();
  await page.getByRole('button', { name: '우선순위 올리기' }).click();
  const routes = JSON.parse(await page.getByTestId('routes').innerText());
  expect(routes[0].rules[1].conditions).toEqual([
    { field: 'query.amount', op: 'gt', value: '100' },
  ]);
  expect(routes[0].rules[1].responses.map((r: { status: number }) => r.status)).toEqual([200, 503]);
});
test('dashboard filters a request and exposes cumulative latency bins', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-performance.html');
  const dash = page.locator('.api-load-dashboard');
  await dash.getByLabel('요청 흐름').selectOption('orders.req.json');
  await expect(dash.getByRole('img', { name: /p50 ms, p95 ms/ })).toBeVisible();
  await dash.getByText('시간축과 구간 선택').press('Enter');
  const cursor = dash.getByRole('slider', { name: /조회 시각/ });
  await cursor.press('Home');
  await dash.getByRole('button', { name: '구간 시작 지정' }).press('Enter');
  await cursor.press('ArrowRight');
  await dash.getByRole('button', { name: '구간 끝 지정' }).press('Enter');
  await expect(dash.getByRole('button', { name: '구간 선택 해제' })).toBeVisible();
  await dash.getByText('분포', { exact: true }).click();
  await expect(dash.getByRole('columnheader', { name: 'CDF %' })).toBeVisible();
  await expect(dash.getByRole('cell', { name: '75', exact: true })).toBeVisible();
});

test('six dashboard charts reflow with pane width and filter HTTP status counts by request', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-performance.html?dashboard');
  const dashboard = page.locator('.api-load-dashboard');
  const charts = dashboard.locator('.api-load-graphs figure');
  await expect(charts).toHaveCount(6);
  for (const [width, columns] of [
    [1280, 3],
    [800, 2],
    [360, 1],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    const positions = await charts.evaluateAll((figures) =>
      figures.map((figure) => {
        const { x, y } = figure.getBoundingClientRect();
        return [x, y];
      }),
    );
    expect(new Set(positions.map(([x]) => x)).size).toBe(columns);
    expect(new Set(positions.map(([, y]) => y)).size).toBe(6 / columns);
    expect(await dashboard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1,
    );
  }
  const statuses = charts.nth(5);
  await expect(statuses.locator('.api-load-graph-legend span')).toHaveText([
    'HTTP 200 7',
    'HTTP 503 3',
  ]);
  await dashboard.getByLabel('요청 흐름').selectOption('stock.req.json');
  await expect(statuses.locator('.api-load-graph-legend span')).toHaveText(['HTTP 503 3']);
  await dashboard.getByText('시간축과 구간 선택').press('Enter');
  await dashboard.getByRole('slider').press('Home');
  await expect(statuses.locator('.api-load-graph-legend span')).toHaveText(['HTTP 503 1']);
  await dashboard.getByLabel('요청 흐름').selectOption('timeout.req.json');
  await expect(statuses.getByText('기록된 HTTP 상태 코드가 없습니다.')).toBeVisible();
});

test('history keeps comparisons, restoration and exports available with a narrow selection list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/tests/ui/fixtures/api-performance.html?history');
  await page.getByRole('tab', { name: '실행 기록' }).click();
  const results = page.locator('.api-load-results');
  const runs = results.getByRole('checkbox');
  await expect(results.getByRole('table', { name: '실행 기록' })).toBeVisible();
  await expect(page.locator('.api-load-dashboard')).toHaveCount(0);
  await expect(runs.first()).toBeChecked();
  await results.getByRole('button', { name: '기준선으로 지정' }).click();
  await expect(results.getByText('기준선', { exact: true })).toBeVisible();
  await runs.first().uncheck();
  await expect(results.getByRole('button', { name: '대시보드에서 보기' })).toHaveCount(0);
  await runs.nth(1).check();
  await results.getByRole('button', { name: '기준선과 비교' }).click();
  await expect(runs.first()).toBeChecked();
  await runs.nth(2).check();
  await expect(runs.nth(3)).toBeDisabled();
  const comparison = results.getByRole('table', { name: '선택한 실행 비교' });
  await expect(comparison).toContainText('110');
  const p95 = comparison.getByRole('row', { name: /^p95 / }).getByRole('cell');
  await expect(p95.nth(0)).toContainText('15 ms');
  await expect(p95.nth(0)).toContainText('+50%');
  await expect(p95.nth(1)).toContainText('10 ms');
  expect(await page.evaluate(() => Reflect.get(window, 'loadResultReads'))).toEqual([]);
  await results.getByRole('button', { name: '대시보드에서 비교' }).click();
  await expect(page.getByRole('tab', { name: '대시보드' })).toBeFocused();
  await expect(page.getByRole('tab', { name: '대시보드' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const charts = page.locator('.api-load-graphs figure');
  await expect(charts).toHaveCount(6);
  await expect(charts.nth(1).locator('.api-load-graph-legend > span')).toHaveCount(5);
  await expect(page.locator('.api-load-kpis dd').first()).toHaveText('110');
  expect(await page.evaluate(() => Reflect.get(window, 'loadResultReads'))).toEqual([
    'run-1',
    'run-0',
    'run-2',
  ]);
  await page.getByRole('button', { name: '실행 기록으로 돌아가기' }).click();
  await expect(page.getByRole('tab', { name: '실행 기록' })).toBeFocused();
  await expect(runs.nth(1)).toBeChecked();
  await expect(runs.first()).toBeChecked();
  await expect(runs.nth(2)).toBeChecked();
  await expect(page.locator('.api-load-dashboard')).toHaveCount(0);
  await results.getByText('결과 내보내기', { exact: true }).press('Enter');
  await expect(results.getByRole('button', { name: 'CSV', exact: true })).toBeVisible();
  await results.getByRole('button', { name: 'JSON', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const out = Reflect.get(window, 'loadExport');
        return out && JSON.parse(out.text).summary.id;
      }),
    )
    .toBe('run-1');
  expect(await results.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await results.getByRole('button', { name: '같은 조건 불러오기' }).click();
  await expect(page.getByRole('tab', { name: '설정' })).toBeFocused();
  await expect(page.getByRole('tab', { name: '설정' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: 'Mock 서버' })).toHaveValue('Mock 2');
  await page.goto('/tests/ui/fixtures/api-performance.html?history&noTimeline');
  await page.getByRole('tab', { name: '실행 기록' }).click();
  await expect(page.locator('.api-load-kpis')).toHaveCount(0);
  await results.getByRole('button', { name: '대시보드에서 보기' }).click();
  await expect(page.getByText('저장된 시간축 표본이 없습니다.')).toBeVisible();
  await expect(page.locator('.api-load-kpis')).toBeVisible();
  await page.goto('/tests/ui/fixtures/api-performance.html?history&empty');
  await page.getByRole('tab', { name: '실행 기록' }).click();
  await expect(page.getByText('저장된 실행이 없습니다.')).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
});

test('viewing a saved run keeps the current run separate through completion', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-performance.html?history');
  const dashboardTab = page.getByRole('tab', { name: '대시보드' });
  const historyTab = page.getByRole('tab', { name: '실행 기록' });
  const count = page.locator('.api-load-kpis dd').first();
  await page.getByRole('button', { name: '실행', exact: true }).click();
  await expect(dashboardTab).toHaveAttribute('aria-selected', 'true');
  await expect(count).toHaveText('5');
  await historyTab.click();
  await page.getByRole('button', { name: '대시보드에서 보기' }).click();
  await expect(count).toHaveText('120');
  await expect(page.getByRole('button', { name: '일시정지', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '현재 실행 보기' }).click();
  await expect(count).toHaveText('5');
  await expect(page.getByRole('button', { name: '일시정지', exact: true })).toBeVisible();
  await historyTab.click();
  await page.getByRole('button', { name: '대시보드에서 보기' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-finish-load')));
  await expect(dashboardTab).toHaveAttribute('aria-selected', 'true');
  await expect(count).toHaveText('120');
  await page.getByRole('button', { name: '이번 실행 결과 보기' }).click();
  await expect(count).toHaveText('25');
});

test('a run finishing while browsing history preserves the selected runs and current tab', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-performance.html?history');
  await page.getByRole('button', { name: '실행', exact: true }).click();
  const history = page.getByRole('tab', { name: '실행 기록' });
  await history.click();
  const table = page.getByRole('table', { name: '실행 기록' });
  const older = table.getByRole('checkbox', { name: /Mock 2$/ });
  await older.check();
  await expect(page.getByRole('button', { name: '같은 조건 불러오기' })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-finish-load')));
  await expect(table.getByRole('checkbox')).toHaveCount(5);
  await expect(older).toBeChecked();
  await expect(history).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.api-load-graphs')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '같은 조건 불러오기' })).toBeEnabled();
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
  await expect(result.getByRole('img')).toHaveCount(2);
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
    const resultTab = pane.getByRole('tab', { name: '측정 결과' });
    await expect(resultTab).toBeFocused();
    const results = pane.getByRole('region', { name: '측정 결과' });
    await expect(results.getByRole('img')).toHaveCount(2);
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
    await pane.getByRole('tab', { name: '설정', exact: true }).press('End');
    await expect(selected(6)).toBeVisible();
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });
}
