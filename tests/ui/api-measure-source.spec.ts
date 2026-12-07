import { expect, test } from '@playwright/test';
const fixture = '/tests/ui/fixtures/api-collections.html?picker';
test('selecting a source from the application sidebar loads the run plan before an explicit start', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&history&tree&liveHistory');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  await page.getByRole('button', { name: '서버 성능 테스트', exact: true }).click();
  const panel = page.getByTestId('api-server-measure');
  const sources = panel.getByRole('complementary', { name: '측정할 요청' });
  const run = panel.getByRole('button', { name: '실행', exact: true });
  const calls = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          apiExchangeCalls: {
            command: string;
            args: { options: { method: string; body?: string } };
          }[];
        }
      ).apiExchangeCalls.filter((c) => c.command === 'api_server_measure'),
    );
  await expect(run).toBeDisabled();
  await sources.getByRole('button', { name: /POST.*example.test\/order/ }).click();
  const selection = panel.getByRole('region', { name: '선택한 요청' });
  await expect(selection).toContainText('Sample order');
  await expect(selection).toContainText('application/json');
  await expect(run).toBeEnabled();
  await panel.getByRole('button', { name: '요청 변경' }).click();
  await sources.getByRole('tab', { name: '컬렉션' }).click();
  await sources.getByRole('button', { name: /GET Invoice/ }).click();
  await expect(selection).toContainText('https://example.test/invoice');
  await expect(selection).toContainText('Accept');
  expect(await calls()).toEqual([]);
  await run.click();
  await expect.poll(async () => (await calls()).map((c) => c.args.options.method)).toEqual(['GET']);
});
test('choosing a measurement source with the keyboard uses the recorded request or its stored collection path', async ({
  page,
}) => {
  await page.goto(fixture + '&tree&history&liveHistory');
  const panel = page.getByRole('complementary', { name: '측정할 요청' });
  const selected = page.getByTestId('picked-source');
  const current = panel.getByRole('button', { name: /POST.*example.test\/order/ });
  await current.focus();
  await expect(selected).toBeEmpty();
  await page.keyboard.press('Enter');
  await expect(selected).toContainText('Sample order');
  const replay = JSON.parse((await selected.textContent())!);
  expect(replay).toMatchObject({
    historySnapshot: true,
    initial: { body: { type: 'json', text: '{"quantity":2}' } },
  });
  await panel.getByRole('searchbox').fill('invoice');
  await panel.getByRole('button', { name: /GET.*invoice/ }).click();
  expect(JSON.parse((await selected.textContent())!)).toMatchObject({
    root: '/work/주문',
    path: 'billing/invoice.req.json',
  });
  await panel.getByRole('tab', { name: '요청 기록' }).press('ArrowRight');
  await expect(panel.getByRole('tab', { name: '컬렉션' })).toBeFocused();
  const invoice = panel.getByRole('button', { name: /GET Invoice/ });
  await invoice.click();
  await expect(invoice).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('searchbox').fill('no-such-request');
  await expect(panel.getByRole('status')).toHaveText('일치하는 요청이 없습니다.');
});

test('a scoped runner defaults to saved HTTP requests and can include unfiled history', async ({
  page,
}) => {
  await page.goto(fixture + '&tree&history&scope');
  const panel = page.getByRole('complementary');
  await expect(panel.getByRole('tab', { name: '컬렉션' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByLabel('컬렉션 필터')).toHaveValue('/work/주문');
  await expect(panel.getByRole('button', { name: /broken/ })).toHaveCount(0);
  await panel.getByRole('tab', { name: '요청 기록' }).click();
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  await panel.getByLabel('컬렉션 필터').selectOption('');
  await expect(panel.getByRole('listitem')).toHaveCount(3);
  const rows = panel.getByRole('listitem').getByRole('button');
  await rows.first().focus();
  await page.keyboard.press('End');
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(rows.first()).toBeFocused();
  await panel.getByRole('searchbox').fill('/order?');
  await panel.getByRole('listitem').getByRole('button').click();
  expect(JSON.parse((await page.getByTestId('picked-source').textContent())!)).toMatchObject({
    historySnapshot: false,
    initial: { url: 'https://example.test/order?key=***' },
  });
});

test('empty, failed and locked source lists keep selection explicit', async ({ page }) => {
  await page.goto(fixture + '&historyError');
  const panel = page.getByRole('complementary');
  await expect(panel.getByRole('alert')).toHaveText('이력을 읽을 수 없습니다.');
  await panel.getByRole('button', { name: '새로고침' }).click();
  await expect(panel.getByRole('status')).toHaveText('전송한 요청이 없습니다.');
  await panel.getByRole('tab', { name: '컬렉션' }).click();
  await expect(panel.getByRole('status')).toHaveText('저장한 HTTP 요청이 없습니다.');
  await page.goto(fixture + '&history&disabled');
  await expect(panel.getByRole('listitem').getByRole('button').first()).toBeDisabled();
  await expect(page.getByTestId('picked-source')).toBeEmpty();
});
