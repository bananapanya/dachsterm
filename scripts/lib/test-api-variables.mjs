import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { maySaveSecrets } from './local-shell.mjs';

export async function testApiVariables(page, root) {
  const credential = randomUUID(),
    ticket = randomUUID();
  const received = [];
  let starts = 0;
  const server = createServer((req, res) => {
    if (req.url === '/start') {
      starts++;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Set-Cookie', 'replay=ready; Path=/');
      res.end(JSON.stringify({ ticket }));
    } else {
      const sequence = received.length === 0 ? '001' : '002';
      received.push(
        req.url === '/verify/' + ticket + '?n=' + sequence &&
          req.headers.authorization === 'Bearer ' + credential &&
          req.headers.cookie?.includes('replay=ready') &&
          req.headers['x-trace'] === 'a, b',
      );
      res.writeHead(received.at(-1) ? 204 : 400).end();
    }
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const invoke = (command, args) =>
    page.evaluate(
      ([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a),
      [command, { root, ...args }],
    );
  const collection = page.getByRole('treeitem').filter({ hasText: '주문 모음' });
  const envName = 'native-env';
  // The app saves a value under a name like this one only as a secret.
  const variable = maySaveSecrets ? 'credential' : 'visitor';
  try {
    for (const [name, doc] of [
      [
        '시작',
        {
          url: '{{baseUrl}}/start',
          extract: [
            { source: 'jsonPath', expression: '$.ticket', scope: 'runtime', name: 'sessionId' },
          ],
        },
      ],
      [
        '확인',
        {
          url: '{{baseUrl}}/verify/{{sessionId}}?n={{$seq 3}}',
          auth: { type: 'bearer', secret: `{{${variable}}}` },
          headers: [
            { name: 'X-Trace', value: 'a' },
            { name: 'X-Trace', value: 'b' },
          ],
        },
      ],
    ]) {
      const path = name + '.req.json';
      await invoke('api_tree_apply', {
        action: { kind: 'create', parent: '', itemKind: 'request', name },
      });
      const snap = await invoke('api_request_read', { path });
      await invoke('api_request_save', {
        path,
        document: { ...snap.document, ...doc },
        revision: snap.revision,
      });
    }
    await page
      .getByRole('tabpanel', { name: 'API', exact: true })
      .getByRole('button', { name: '새로고침' })
      .click();
    await collection.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '환경 편집…' }).click();
    const pane = page.locator('.api-variable-pane');
    await pane.getByRole('button', { name: '환경 추가' }).click();
    await pane.getByRole('textbox', { name: '환경 이름' }).fill(envName);
    await pane.getByRole('button', { name: '추가', exact: true }).click();
    await pane.getByLabel('1행 이름').fill('baseUrl');
    await pane
      .getByRole('row')
      .filter({ has: page.getByLabel('1행 이름') })
      .getByRole('textbox', { name: '값', exact: true })
      .fill('http://127.0.0.1:' + server.address().port);
    await pane.getByLabel('2행 이름').fill(variable);
    const row = pane.getByRole('row').filter({ has: page.getByLabel('2행 이름') });
    if (maySaveSecrets) await row.getByRole('checkbox', { name: '비밀', exact: true }).check();
    else console.log("SKIP the secret variable: it would go into the person's own Keychain");
    await row.getByLabel('값', { exact: true }).fill(credential);
    await pane.getByRole('button', { name: '저장', exact: true }).click();
    await expect(pane.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
    await expect
      .poll(async () => {
        const raw = await readFile(
          path.join(root, 'environments', envName + '.json'),
          'utf8',
        ).catch(() => null);
        return raw !== null && raw.includes(credential) === !maySaveSecrets;
      })
      .toBe(true);
    const open = async (name) => {
      await page.getByRole('treeitem').filter({ hasText: name }).dblclick();
      return page.locator('.api-request-shell:visible').filter({
        has: page.locator('.api-request-path').getByText(name, { exact: true }),
      });
    };
    const start = await open('시작');
    await start.getByLabel('환경', { exact: true }).selectOption('env:' + envName);
    await start.getByRole('tab', { name: '변수·추출' }).click();
    const vars = start.locator('.api-variable-rules table').first();
    await vars.getByLabel('1행 값').fill('false');
    await start.getByLabel('변수 이름', { exact: true }).last().fill('unfinished');
    await start.getByRole('tab', { name: '검증', exact: true }).click();
    const addCheck = start.getByRole('combobox', { name: '규칙 추가', exact: true });
    await addCheck.selectOption('status');
    const rule = start.locator('.api-check-rule').first();
    await rule.getByRole('button', { name: '이름 지정' }).click();
    await rule.getByLabel('이름', { exact: true }).fill('status OK');
    await expect(start.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
    await expect(rule.getByLabel('검증 대상')).toHaveValue('status');
    await rule.getByLabel('비교 방식').selectOption('eq');
    await rule.getByLabel('기대값').fill('200');
    await addCheck.selectOption('status');
    await start.locator('.api-check-rule').nth(1).getByLabel('기대값').fill('201');
    await start.getByRole('tab', { name: '변수·추출' }).click();
    await expect(vars.getByLabel('1행 값')).toHaveValue('false');
    await vars.getByLabel('1행 이름').fill('flag');
    await start.getByRole('button', { name: '저장', exact: true }).click();
    await expect
      .poll(
        async () =>
          (await invoke('api_request_read', { path: '시작.req.json' })).document.checks?.length,
      )
      .toBe(2);
    const saved = (await invoke('api_request_read', { path: '시작.req.json' })).document;
    assert.deepEqual(saved.variables, [{ name: 'flag', value: 'false' }]);
    assert.equal(saved.extract.length, 1);
    assert.equal(saved.extract[0].name, 'sessionId');
    assert.equal(starts, 0);
    await start.getByRole('button', { name: '보내기', exact: true }).click();
    const response = start.getByRole('region', { name: '응답', exact: true });
    await expect(response).toContainText('200 OK');
    await response.getByRole('button', { name: '검증 결과', exact: true }).click();
    const verdicts = response.getByRole('region', { name: '검증 결과' });
    await expect(verdicts).toContainText('통과 1 · 실패 1');
    await expect(verdicts.locator('tbody tr').first()).toContainText('status OK');
    await verdicts.getByRole('button', { name: '실패만 보기' }).click();
    await expect(verdicts.locator('tbody tr')).toHaveCount(1);
    await expect(verdicts.locator('td[data-value] .api-verdict-value')).toHaveText(['201', '200']);
    assert.equal(starts, 1);
    const verify = await open('확인');
    await expect(verify.getByLabel('환경', { exact: true })).toHaveValue('env:' + envName);
    await expect(verify.getByTestId('api-url').locator('.editor-variable').first()).toBeVisible();
    await verify.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(verify.getByRole('region', { name: '응답', exact: true })).toContainText('204');
    assert.deepEqual(received, [true]);
    await verify.getByRole('button', { name: '보내기 옵션' }).click();
    await page.getByRole('menuitem', { name: '이 요청으로 API 성능 테스트…' }).click();
    const measurement = page.getByTestId('api-server-measure').filter({ visible: true });
    await measurement.getByRole('spinbutton', { name: '요청 수', exact: true }).fill('2');
    await measurement.getByRole('button', { name: '실행', exact: true }).click();
    const samples = measurement
      .getByRole('table', { name: '요청별 측정 결과' })
      .locator('tbody tr');
    await expect(samples).toHaveCount(2, { timeout: 15000 });
    await expect(samples.getByRole('cell', { name: '204', exact: true })).toHaveCount(2);
    assert.deepEqual(received, [true, true, true]);
    const visible = await measurement.innerText();
    assert(!visible.includes(ticket) && !visible.includes(credential));
    console.log(
      `PASS original request replay resolves ${maySaveSecrets ? 'OS credentials' : 'variables'}` +
        ' and runtime path, snapshots sequence once, preserves duplicate headers and collection cookie, and keeps resolved secrets out of results',
    );
    console.log(
      `PASS shared environment, ${maySaveSecrets ? 'secure credential, ' : ''}` +
        'runtime extraction and non-consuming sequence preview across native request tabs',
    );
  } finally {
    try {
      const state = await invoke('api_variable_state', { path: '' });
      if (state.environments.some((e) => e.name === envName))
        await invoke('api_variable_save', {
          scope: 'environment',
          path: '',
          environment: envName,
          variables: [],
          revision: state.revision,
        });
    } finally {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
  }
}
