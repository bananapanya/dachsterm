import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { mac } from './local-shell.mjs';
import { pickFile } from './mac-picker.mjs';
import { showSidebarView } from '../native-workspace.mjs';

export async function testApiRunner(page, pid, directory) {
  const seen = [];
  let stage = 'AP.10 collection setup';
  let failSecond = false;
  const responseOnly = randomUUID();
  const server = createServer((request, response) => {
    seen.push([request.url, request.headers['x-row']]);
    if (failSecond && request.url === '/two') response.statusCode = 503;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ value: responseOnly }));
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    const invoke = (command, args) =>
      page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
    const address = 'http://127.0.0.1:' + server.address().port;
    const operation = (id, summary) => ({
      get: { operationId: id, summary, responses: { 200: { description: 'success' } } },
    });
    const title = 'Runner native';
    const spec = {
      openapi: '3.0.3',
      info: { title, version: '1' },
      servers: [{ url: address }],
      paths: { '/one': operation('one', 'First'), '/two': operation('two', 'Second') },
    };
    const { root } = await invoke('api_exchange_import', { text: JSON.stringify(spec), directory });
    const tree = await invoke('api_tree', { root });
    const [one, two] = ['First', 'Second'].map((n) => tree.items.find((i) => i.name === n));
    assert.ok(one && two);
    for (const request of [one, two]) {
      const snap = await invoke('api_request_read', { root, path: request.path });
      const document = {
        ...snap.document,
        headers: [{ name: 'X-Row', value: '{{batchRow}}' }],
        checks: [{ label: 'HTTP 200', target: 'status', selector: '', op: 'eq', expected: '200' }],
      };
      await invoke('api_request_save', {
        root,
        path: request.path,
        document,
        revision: snap.revision,
      });
    }
    const env = 'runner-production';
    const state = await invoke('api_variable_state', { root, path: '' });
    await invoke('api_variable_save', {
      root,
      path: '',
      revision: state.revision,
      scope: 'environment',
      environment: env,
      production: true,
      variables: [{ name: 'baseUrl', value: address }],
    });
    await showSidebarView(page, 'API');
    await page
      .getByRole('tabpanel', { name: 'API', exact: true })
      .getByRole('button', { name: '새로고침' })
      .click();
    const row = page.getByRole('treeitem', { name: title, exact: true });
    const menu = async (label) => {
      await row.click({ button: 'right' });
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    };
    stage = 'AP.10 sidebar and CSV selection';
    await menu('실행…');
    const pane = page.locator('.api-runner:visible');
    await pane.getByRole('button', { name: 'Second 위로 이동' }).click();
    await pane.getByLabel('환경', { exact: true }).selectOption('env:' + env);
    const csv = path.join(directory, 'runner-rows.csv');
    await writeFile(csv, 'batchRow\r\nA\r\nB\r\n');
    // The picker's command also reads the file. Where a Mac's picker is stood in for, the rows are
    // what the file holds, and reading it is left to the app's own tests.
    const pickRows = (file, rows) =>
      pickFile(page, () => pane.getByRole('button', { name: 'CSV·JSON 데이터 선택' }).click(), {
        pid,
        title: '실행 데이터 선택',
        command: 'api_runner_data',
        file,
        answer: { name: path.basename(file), rows },
      });
    if (mac) console.log('SKIP reading the CSV and JSON row files: only the picker opens them');
    await pickRows(csv, [{ batchRow: 'A' }, { batchRow: 'B' }]);
    await expect(pane).toContainText('runner-rows.csv · 2행');
    await pane.getByRole('button', { name: '실행', exact: true }).click();
    stage = 'AP.10 production confirmation and sequential exchanges';
    const confirmation = page.getByRole('dialog', {
      name: '운영 환경 ' + env + '에서 실행할까요?',
    });
    await expect(confirmation).toBeVisible();
    assert.deepEqual(seen, []);
    await confirmation.getByRole('button', { name: '실행', exact: true }).click();
    await expect(pane.locator('.api-run-report-metrics')).toHaveAccessibleName(
      /^총 4건 · 통과 4 · 실패 0/,
      { timeout: 15000 },
    );
    await expect(pane.getByRole('button', { name: '결과 내보내기' })).toBeVisible();
    assert.deepEqual(seen, [
      ['/two', 'A'],
      ['/one', 'A'],
      ['/two', 'B'],
      ['/one', 'B'],
    ]);
    await pane
      .getByRole('button', { name: /^통과 ·/ })
      .first()
      .click();
    await expect(pane).toContainText('HTTP 200');
    await expect(pane).toContainText(responseOnly);
    stage = 'AP.10 saved summary and JSON, HTML and JUnit export';
    const [recent] = await invoke('api_runner_results', { root });
    const saved = await invoke('api_runner_result', { root, id: recent.id });
    assert.equal(saved.cells.length, 4);
    assert.ok(!JSON.stringify(saved).includes(responseOnly));
    if (mac) console.log('SKIP the three result exports: only the save picker writes them');
    for (const format of mac ? [] : ['json', 'html', 'junit']) {
      const extension = format === 'junit' ? 'xml' : format;
      await pane.getByRole('combobox', { name: '결과 파일 형식' }).selectOption(format);
      const output = path.join(directory, 'runner-result.' + extension);
      await pickFile(page, () => pane.getByRole('button', { name: '결과 내보내기' }).click(), {
        pid,
        title: '실행 결과 저장',
        suggestedName: 'run-' + saved.timestamp + '.' + extension,
        file: output,
      });
      const read = () => readFile(output, 'utf8');
      await expect.poll(() => read().catch(() => ''), { timeout: 10000 }).not.toBe('');
      const content = await read();
      assert.ok(!content.includes(responseOnly));
      if (format === 'json') assert.deepEqual(JSON.parse(content).cells, saved.cells);
      else if (format === 'html')
        assert.equal(
          await page.evaluate(
            (html) =>
              new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tbody tr')
                .length,
            content,
          ),
          4,
        );
      else assert.ok(content.includes('tests="4" failures="0"'));
    }
    console.log(
      'PASS native collection runner reorders requests, confirms production, binds rows, reports checks' +
        (mac ? ' and' : ', exports four results to JSON, standalone HTML and JUnit and') +
        ' saves a run without retaining response bodies',
    );

    stage = 'AP.10 stop-iteration policy and cancellation';
    failSecond = true;
    await pane.getByRole('button', { name: '실행 설정' }).click();
    await pane.locator('summary').filter({ hasText: '고급 설정' }).click();
    await pane.getByLabel('실패 시').selectOption('stopIteration');
    const runConfirmed = async () => {
      await pane.getByRole('button', { name: '실행', exact: true }).click();
      await confirmation.getByRole('button', { name: '실행', exact: true }).click();
    };
    await runConfirmed();
    await expect(pane.locator('.api-run-report-metrics')).toHaveAccessibleName(
      /^총 2건 · 통과 0 · 실패 2/,
    );
    assert.deepEqual(seen.slice(4), [
      ['/two', 'A'],
      ['/two', 'B'],
    ]);
    failSecond = false;
    await pane.getByRole('button', { name: '실행 설정' }).click();
    await pane.getByLabel('요청 사이 지연 (ms)').fill('10000');
    await runConfirmed();
    await expect.poll(() => seen.length).toBe(7);
    await pane.getByRole('button', { name: '중지', exact: true }).click();
    await expect(pane).toContainText('실행 취소됨');
    assert.equal(seen.length, 7);
    console.log(
      'PASS failed step skips the rest of its iteration and stopping an active run cancels its delay',
    );

    stage = 'AP.10 JSON rows and failure policies';
    failSecond = true;
    await pane.getByRole('button', { name: '실행 설정' }).click();
    await pane.getByLabel('요청 사이 지연 (ms)').fill('0');
    const jsonFile = path.join(directory, 'runner-rows.json');
    await writeFile(jsonFile, JSON.stringify([{ batchRow: 'C' }, { batchRow: 'D' }]));
    await pickRows(jsonFile, [{ batchRow: 'C' }, { batchRow: 'D' }]);
    await expect(pane).toContainText('runner-rows.json · 2행');
    const before = seen.length;
    await pane.getByLabel('실패 시').selectOption('stop');
    await runConfirmed();
    await expect(pane.locator('.api-run-report-metrics')).toHaveAccessibleName(
      /^총 1건 · 통과 0 · 실패 1/,
    );
    assert.deepEqual(seen.slice(before), [['/two', 'C']]);
    await pane.getByRole('button', { name: '실행 설정' }).click();
    await pane.getByLabel('실패 시').selectOption('continue');
    await runConfirmed();
    await expect(pane.locator('.api-run-report-metrics')).toHaveAccessibleName(
      /^총 4건 · 통과 2 · 실패 2/,
    );
    assert.deepEqual(seen.slice(before + 1), [
      ['/two', 'C'],
      ['/one', 'C'],
      ['/two', 'D'],
      ['/one', 'D'],
    ]);
    console.log(
      'PASS JSON row data and both stop-run and continue policies matched requests recorded by the server',
    );

    stage = 'AP.13 reimport preview and apply';
    const revised = {
      ...spec,
      paths: { '/v2/one': spec.paths['/one'], '/new': operation('three', 'Third') },
    };
    await menu('스펙 다시 가져오기…');
    const dialog = page.getByRole('dialog', { name: '스펙 다시 가져오기…' });
    await dialog.getByRole('button', { name: '붙여 넣기', exact: true }).click();
    await dialog.getByRole('textbox').fill(JSON.stringify(revised));
    await dialog.getByRole('button', { name: '변경 목록 보기' }).click();
    await expect(dialog).toContainText('스펙에 없음 · ' + two.path);
    await expect(dialog).toContainText('수정 · ' + one.path);
    assert.equal(
      (await invoke('api_request_read', { root, path: one.path })).document.url,
      '{{baseUrl}}/one',
    );
    await dialog.getByRole('button', { name: '변경 적용' }).click();
    await expect(dialog).toBeHidden();
    const updated = await invoke('api_request_read', { root, path: one.path });
    assert.equal(updated.document.url, '{{baseUrl}}/v2/one');
    assert.equal(updated.document.headers[0].value, '{{batchRow}}');
    assert.equal(updated.document.checks[0].label, 'HTTP 200');
    const newTree = await invoke('api_tree', { root });
    assert.ok(newTree.items.find((i) => i.path === two.path)?.specRemoved);
    assert.ok(newTree.items.some((i) => i.name === 'Third'));
    console.log(
      'PASS native reimport previews added, changed and missing operations and preserves edited headers and checks on apply',
    );
  } catch (error) {
    throw new Error(stage, { cause: error });
  } finally {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
}
