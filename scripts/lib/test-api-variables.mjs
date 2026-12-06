import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';

export async function testApiVariables(page, root) {
  const credential = randomUUID(),
    ticket = randomUUID();
  const received = [];
  const server = createServer((req, res) => {
    if (req.url === '/start') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ticket }));
    } else {
      received.push(
        req.url === '/verify/' + ticket + '?n=001' &&
          req.headers.authorization === 'Bearer ' + credential,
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
          auth: { type: 'bearer', secret: '{{credential}}' },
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
    await pane.getByRole('button', { name: '행 추가' }).click();
    await pane.getByLabel('1행 이름').fill('baseUrl');
    await pane
      .getByRole('textbox', { name: '값', exact: true })
      .fill('http://127.0.0.1:' + server.address().port);
    await pane.getByRole('button', { name: '행 추가' }).click();
    await pane.getByLabel('2행 이름').fill('credential');
    const row = pane.getByRole('row').filter({ has: page.getByLabel('2행 이름') });
    await row.getByRole('checkbox', { name: '비밀', exact: true }).check();
    await row.getByLabel('값', { exact: true }).fill(credential);
    await pane.getByRole('button', { name: '저장', exact: true }).click();
    await expect(pane.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
    await expect
      .poll(async () => {
        const raw = await readFile(
          path.join(root, 'environments', envName + '.json'),
          'utf8',
        ).catch(() => null);
        return raw !== null && !raw.includes(credential);
      })
      .toBe(true);
    const open = async (name) => {
      await page.getByRole('treeitem').filter({ hasText: name }).dblclick();
      return page.locator('.api-request-shell:visible').filter({
        has: page.locator('.api-request-title span').filter({ hasText: '› ' + name }),
      });
    };
    const start = await open('시작');
    await start.getByLabel('환경', { exact: true }).selectOption('env:' + envName);
    await start.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(start.getByRole('region', { name: '응답', exact: true })).toContainText('200 OK');
    const verify = await open('확인');
    await expect(verify.getByLabel('환경', { exact: true })).toHaveValue('env:' + envName);
    await expect(verify.getByTestId('api-url').locator('.editor-variable').first()).toBeVisible();
    await verify.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(verify.getByRole('region', { name: '응답', exact: true })).toContainText('204');
    assert.deepEqual(received, [true]);
    console.log(
      'PASS shared environment, secure credential, runtime extraction and non-consuming sequence preview across native request tabs',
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
