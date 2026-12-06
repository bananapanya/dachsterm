import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';

export async function testApiServerPerformance(page) {
  const received = { '/timed': [], '/busy': [], '/cancel': [], '/submit': [] };
  let active = 0;
  let peak = 0;
  let cancelledSocketClosed = false;
  let submitted;
  const server = createServer(async (req, res) => {
    const hits = received[req.url];
    if (!Array.isArray(hits)) {
      res.writeHead(404).end();
      return;
    }
    hits.push(req.method);
    if (req.url === '/submit') {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf8');
      submitted = { contentType: req.headers['content-type'], body };
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/cancel') {
      // Hold the first request open until cancellation closes its socket.
      res.once('close', () => {
        cancelledSocketClosed = true;
      });
      return;
    }
    const status = req.url === '/busy' ? 503 : hits.length % 2 ? 201 : 202;
    active++;
    peak = Math.max(peak, active);
    await delay(120);
    active--;
    res.writeHead(status).end();
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    await page.getByRole('button', { name: '서버 성능 테스트', exact: true }).click();
    const pane = page.getByTestId('api-server-measure');
    const url = pane.getByRole('textbox', { name: '서버 URL' });
    const count = pane.getByRole('spinbutton', { name: '요청 수', exact: true });
    const concurrency = pane.getByRole('combobox', { name: '동시 요청 수', exact: true });
    const method = pane.getByRole('combobox', { name: '메서드', exact: true });
    const start = pane.getByRole('button', { name: '실행', exact: true });
    const rows = pane.locator('tbody tr');
    const origin = 'http://127.0.0.1:' + server.address().port;

    await url.fill(origin + '/timed');
    await count.fill('4');
    await concurrency.selectOption('2');
    await start.click();
    await expect(rows).toHaveCount(4, { timeout: 15000 });
    await expect(start).toBeEnabled();
    assert.deepEqual(received['/timed'], ['GET', 'GET', 'GET', 'GET']);
    assert.equal(peak, 2, 'two GET requests should overlap at the measured server');
    for (const status of [201, 202])
      await expect(rows.getByRole('cell', { name: String(status), exact: true })).toHaveCount(2);
    const latencies = await rows.getByRole('cell', { name: /[\d.,]+\s*ms$/ }).allTextContents();
    assert.equal(latencies.length, 4);
    for (const elapsed of latencies)
      assert.ok(parseFloat(elapsed.replaceAll(',', '')) >= 100, 'server-side delay is measured');

    await url.fill(origin + '/busy');
    await count.fill('3');
    await concurrency.selectOption('1');
    await start.click();
    await expect(rows.getByRole('cell', { name: '503', exact: true })).toBeVisible();
    await expect(start).toBeEnabled();
    await expect(rows).toHaveCount(1);
    assert.deepEqual(received['/busy'], ['GET']);

    await url.fill(origin + '/submit');
    await count.fill('1');
    await method.selectOption('POST');
    await pane.getByRole('combobox', { name: 'Content-Type' }).selectOption('application/json');
    await pane.getByRole('textbox', { name: '요청 본문' }).fill('{"example":42}');
    await start.click();
    await expect(rows.getByRole('cell', { name: '204', exact: true })).toBeVisible();
    await expect(start).toBeEnabled();
    assert.deepEqual(received['/submit'], ['POST']);
    assert.match(submitted.contentType, /^application\/json\b/i);
    assert.equal(submitted.body, '{"example":42}');

    await url.fill(origin + '/cancel');
    await count.fill('3');
    await method.selectOption('GET');
    await start.click();
    await expect.poll(() => received['/cancel'].length).toBe(1);
    await pane.getByRole('button', { name: '중단', exact: true }).click();
    await expect(start).toBeEnabled();
    await expect.poll(() => cancelledSocketClosed).toBe(true);
    await delay(1200);
    assert.deepEqual(received['/cancel'], ['GET']);
    assert.deepEqual(
      await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('api_collection_list')),
      [],
    );
    console.log(
      'PASS concurrent HTTP timing and status codes, POST body, overload stop and cancellation without a collection',
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
