import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';

export async function testApiServerPerformance(page) {
  const received = {
    '/fixed': [],
    '/timed': [],
    '/busy': [],
    '/cancel': [],
    '/submit': [],
    '/auth': [],
    '/response': [],
  };
  const bearer = 'Bearer ' + randomBytes(24).toString('hex');
  const authorized = [];
  let active = 0;
  let peak = 0;
  const overlaps = [];
  const fixedOverlaps = [];
  let cancelledSocketsClosed = 0;
  let submitted;
  const server = createServer(async (req, res) => {
    const hits = received[req.url];
    if (!Array.isArray(hits)) {
      res.writeHead(404).end();
      return;
    }
    hits.push(req.method);
    if (req.url === '/response') {
      const index = hits.length;
      if (index === 3) {
        res.destroy();
        return;
      }
      res.writeHead(200, {
        'Content-Type': index === 1 ? 'application/json' : 'text/plain',
        'X-Sample-Number': String(index),
        'Set-Cookie': 'session=' + bearer.slice(7),
      });
      res.end(
        index === 1 ? '{"sample":1}' : 'response-two ' + 'x'.repeat(20 * 1024) + 'hidden-tail',
      );
      return;
    }
    if (req.url === '/auth') {
      const matches = req.headers.authorization === bearer;
      authorized.push(matches);
      res.writeHead(matches ? 200 : 401).end();
      return;
    }
    if (req.url === '/submit') {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf8');
      submitted = { contentType: req.headers['content-type'], body };
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/cancel') {
      // Keep both occupied slots open until cancellation closes their sockets.
      res.once('close', () => {
        cancelledSocketsClosed++;
      });
      return;
    }
    const status = req.url === '/busy' ? 503 : hits.length % 2 ? 201 : 202;
    active++;
    if (req.url === '/timed') overlaps.push(active);
    if (req.url === '/fixed') fixedOverlaps.push(active);
    peak = Math.max(peak, active);
    await delay(120);
    active--;
    res.writeHead(status).end();
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const pane = page.getByTestId('api-server-measure').filter({ visible: true });
    const opened = new Set();
    async function prepare(route, post = false, withAuth = false) {
      await page.getByRole('button', { name: '새 API 요청', exact: true }).click();
      const editor = page.locator('.api-request-shell:visible');
      await expect(editor).toBeVisible();
      opened.add(await page.locator('.session-tab.selected').getAttribute('data-tab-key'));
      const address = editor.getByTestId('api-url').getByRole('textbox');
      await address.focus();
      await page.keyboard.insertText(origin + route);
      if (withAuth) {
        await editor.getByRole('tab', { name: 'Headers', exact: true }).click();
        await editor.getByLabel('1행 이름', { exact: true }).fill('Authorization');
        const field = editor.getByLabel('1행 값', { exact: true });
        await expect(field).toBeVisible();
        await field.fill(bearer).catch(() => {
          throw new Error('Cannot enter the temporary test credential');
        });
      }
      if (post) {
        await editor.getByRole('combobox', { name: '메서드', exact: true }).selectOption('POST');
        await editor.getByRole('tab', { name: 'Body', exact: true }).click();
        await editor.getByRole('radio', { name: 'Raw', exact: true }).check();
        await editor.locator('.api-body-editor').getByRole('textbox').focus();
        await page.keyboard.insertText('{"example":42}');
      }
      await editor.getByRole('button', { name: '보내기 옵션' }).click();
      await page.getByRole('menuitem', { name: '이 요청으로 API 성능 테스트…' }).click();
      await expect(pane.getByRole('region', { name: '선택한 요청' })).toContainText(route);
      opened.add(await page.locator('.session-tab.selected').getAttribute('data-tab-key'));
    }
    const count = pane.getByRole('spinbutton', { name: '요청 수', exact: true });
    const concurrency = pane.getByRole('spinbutton', { name: '동시 요청 수', exact: true });
    const start = pane.getByRole('button', { name: '실행', exact: true });
    const results = pane.getByRole('region', { name: '측정 결과' });
    const rows = results.getByRole('table', { name: '요청별 측정 결과' }).locator('tbody tr');
    await prepare('/fixed');
    await expect(pane.getByRole('button', { name: '동시 요청', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await count.fill('3');
    await concurrency.fill('3');
    await start.click();
    await expect(rows).toHaveCount(3);
    await expect(start).toBeEnabled();
    assert.deepEqual(received['/fixed'], ['GET', 'GET', 'GET']);
    assert.deepEqual(fixedOverlaps, [1, 2, 3]);
    await expect(results.getByRole('region', { name: '직렬 기준' })).toHaveCount(0);
    await prepare('/timed');
    await pane.getByRole('button', { name: '직렬과 비교', exact: true }).click();
    await count.fill('6');
    await concurrency.fill('3');
    await expect(
      pane.getByText(
        '총 6건 중 먼저 3건을 하나씩 보냅니다. 이어서 3건을 최대 3건까지 동시에 진행합니다.',
      ),
    ).toBeVisible();
    await start.click();
    await expect(rows).toHaveCount(6, { timeout: 15000 });
    await expect(start).toBeEnabled();
    assert.deepEqual(received['/timed'], Array(6).fill('GET'));
    assert.deepEqual(overlaps, [1, 1, 1, 1, 2, 3]);
    await expect(results.getByRole('region', { name: '직렬 기준' })).toContainText('완료 3/3건');
    await expect(results.getByRole('region', { name: '동시 요청' })).toContainText('완료 3/3건');
    const peakLabel = results
      .getByRole('region', { name: '동시 요청' })
      .getByText('관측된 최대 동시 요청 수');
    await expect(peakLabel.locator('+ dd')).toHaveText(String(peak));
    await expect(results.getByText(/응답 시간 중앙값 차이.+직렬 3건, 동시 3건/)).toBeVisible();
    assert.equal(peak, 3, 'three GET requests should overlap at the measured server');
    for (const status of [201, 202])
      await expect(rows.getByRole('cell', { name: String(status), exact: true })).toHaveCount(3);
    const latencies = await rows.getByRole('cell', { name: /[\d.,]+\s*ms$/ }).allTextContents();
    assert.equal(latencies.length, 6);
    for (const elapsed of latencies)
      assert.ok(parseFloat(elapsed.replaceAll(',', '')) >= 100, 'server-side delay is measured');

    await prepare('/busy');
    await count.fill('3');
    await concurrency.fill('1');
    await start.click();
    await expect(rows.getByRole('cell', { name: '503', exact: true })).toBeVisible();
    await expect(start).toBeEnabled();
    await expect(rows).toHaveCount(1);
    assert.deepEqual(received['/busy'], ['GET']);

    await prepare('/submit', true);
    await count.fill('1');
    await start.click();
    await expect(rows.getByRole('cell', { name: '204', exact: true })).toBeVisible();
    await expect(start).toBeEnabled();
    assert.deepEqual(received['/submit'], ['POST']);
    await expect(results.locator('.api-measure-charts figure')).toHaveCount(6);
    await expect(results.getByText('처리량', { exact: true }).locator('+ dd')).toHaveText('—');
    await expect(results.getByText('응답 시간 p95', { exact: true }).locator('+ dd')).toHaveText(
      '—',
    );
    assert.match(submitted.contentType, /^application\/json\b/i);
    assert.equal(submitted.body, '{"example":42}');

    for (const [withAuth, expected] of [
      [false, 401],
      [true, 200],
    ]) {
      await prepare('/auth', false, withAuth);
      await count.fill('1');
      await start.click();
      await expect(rows.getByRole('cell', { name: String(expected), exact: true })).toBeVisible();
      await expect(start).toBeEnabled();
      assert.ok(!(await pane.innerText()).includes(bearer));
    }
    assert.deepEqual(authorized, [false, true]);

    await prepare('/response');
    await count.fill('3');
    await concurrency.fill('1');
    await start.click();
    await expect(rows).toHaveCount(3);
    await expect(start).toBeEnabled();
    const inspect = async (index) => {
      const name = '요청 ' + index + ' 상세';
      await results.getByRole('button', { name, exact: true }).click();
      return results.getByRole('region', { name, exact: true });
    };
    const first = await inspect(1);
    await first.getByText(/응답 헤더 \(/).click();
    await expect(first.getByText('x-sample-number', { exact: true })).toBeVisible();
    await expect(first.getByText('x-sample-number', { exact: true }).locator('+ dd')).toHaveText(
      '1',
    );
    await expect(first.locator('pre')).toContainText('"sample": 1');
    const second = await inspect(2);
    await second.getByText(/응답 헤더 \(/).click();
    await expect(second.getByText('x-sample-number', { exact: true }).locator('+ dd')).toHaveText(
      '2',
    );
    await expect(second).toContainText(/앞 16 KiB/);
    const preview = await second.locator('pre').textContent();
    assert.equal(Buffer.byteLength(preview), 16 * 1024);
    assert.ok(preview.startsWith('response-two ') && !preview.includes('hidden-tail'));
    assert.ok(!(await second.innerText()).includes(bearer.slice(7)));
    const lost = await inspect(3);
    await expect(lost).toContainText('전송 오류');
    await expect(lost).toContainText('수신한 응답 정보가 없습니다.');
    assert.deepEqual(received['/response'], ['GET', 'GET', 'GET']);

    await prepare('/cancel');
    await count.fill('3');
    await concurrency.fill('2');
    await start.click();
    await expect.poll(() => received['/cancel'].length).toBe(2);
    await pane.getByRole('button', { name: '중단', exact: true }).click();
    await expect(start).toBeEnabled();
    await expect.poll(() => cancelledSocketsClosed).toBe(2);
    await delay(1200);
    assert.deepEqual(received['/cancel'], ['GET', 'GET']);
    assert.deepEqual(
      await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('api_collection_list')),
      [],
    );
    for (const key of [...opened].reverse()) {
      const tab = page
        .locator('.session-tab')
        .filter({ has: page.getByRole('tab') })
        .and(page.locator('[data-tab-key="' + key + '"]'));
      await tab.getByRole('button', { name: /닫기/ }).click();
      const discard = page.getByRole('button', { name: '변경 내용 버리기' });
      if (await discard.isVisible()) await discard.click();
      await expect(tab).toHaveCount(0);
    }
    console.log(
      'PASS concurrent HTTP timing and status codes, POST body, overload stop and cancellation without a collection',
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
