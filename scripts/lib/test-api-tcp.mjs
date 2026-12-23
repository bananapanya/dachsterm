import { testRunnerTcp } from './test-api-runner-tcp.mjs';
import { testTcpPreview } from './test-api-tcp-preview.mjs';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { expect } from '@playwright/test';

export async function testApiTcp(page, root) {
  const invoke = (name, args) =>
    page.evaluate(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a), [name, args]);
  const id = randomUUID();
  const name = '새 TCP 요청';
  await page.getByRole('treeitem').filter({ hasText: '주문 모음' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '새 TCP 요청', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const client = page.locator('.tcp-pane').filter({ hasText: name });
  await expect(client).toBeVisible();
  await testTcpPreview(invoke, root, name + '.req.json');
  await client.getByRole('button', { name: 'TCP Mock', exact: true }).click();
  const listenerPort = client.getByRole('spinbutton', { name: '수신 포트', exact: true });
  await listenerPort.fill('0');
  const rule = client.locator('.tcp-mock-rule').first();
  await rule.getByLabel('조건 값', { exact: true }).fill('^PING$');
  await rule.getByLabel('응답', { exact: true }).fill('PONG');
  await client.getByRole('button', { name: '저장', exact: true }).click();
  await client.getByRole('button', { name: 'Mock 시작', exact: true }).click();
  await expect(client.locator('output')).toContainText('수신 대기 중');
  const peer = createConnection({
    host: '127.0.0.1',
    port: Number(await listenerPort.inputValue()),
  });
  try {
    peer.setTimeout(5000, () => peer.destroy(new Error('TCP Mock reply timed out')));
    peer.write('PING');
    let reply = '';
    for await (const chunk of peer) {
      reply += chunk.toString('ascii');
      if (reply.length >= 4) break;
    }
    expect(reply).toBe('PONG');
  } finally {
    peer.destroy();
    await client.getByRole('button', { name: 'Mock 중지', exact: true }).click();
  }
  await expect(client.getByRole('button', { name: 'Mock 시작', exact: true })).toBeEnabled();
  await client.getByRole('button', { name: '메시지', exact: true }).click();
  console.log(
    'PASS a saved TCP request starts a loopback mock from its editor, answers an independent TCP client, and stops',
  );
  const composer = client.getByRole('region', { name: '메시지 작성' });
  await composer.getByLabel('보낼 내용').fill('echo');
  const preview = client.getByRole('region', { name: '전송 바이트 미리보기' });
  await expect(preview.getByLabel('HEX 덤프')).toContainText(/65\s*63\s*68\s*6F/i);
  await expect(composer.getByRole('button', { name: '보내기', exact: true })).toBeDisabled();
  try {
    await invoke('api_tcp_open', {
      id,
      root,
      path: name + '.req.json',
      environment: '',
      source: { kind: 'local' },
      listener: true,
      config: {
        host: '127.0.0.1',
        port: 0,
        timeoutMs: 10000,
        encoding: 'utf8',
        framing: { kind: 'raw' },
        rules: [{ kind: 'regex', pattern: '^echo$', mode: 'text', value: '응답' }],
      },
    });
    const status = () => invoke('api_tcp_poll', { id, after: 0 });
    await expect.poll(async () => (await status()).state).toBe('connected');
    await client.getByLabel('포트', { exact: true }).fill(String((await status()).port));
    const checkTab = client.getByRole('button', { name: '검증', exact: true });
    await checkTab.click();
    const addCheck = client.getByRole('combobox', { name: '규칙 추가', exact: true });
    await addCheck.selectOption('body');
    await client.locator('.api-check-rule').first().getByLabel('기대값').fill('응답');
    await addCheck.selectOption('hex');
    const hex = client.locator('.api-check-rule').nth(1);
    await hex.getByLabel('이름 또는 경로').fill('0:2');
    await hex.getByLabel('기대값').fill('FFFF');
    await expect(hex.getByLabel('이름 또는 경로')).toHaveValue('0:2');
    await expect(hex.getByLabel('기대값')).toHaveValue('FFFF');
    await client.getByRole('button', { name: '메시지', exact: true }).click();
    await client.getByRole('button', { name: '저장', exact: true }).first().click();
    await expect
      .poll(
        async () =>
          (await invoke('api_request_read', { root, path: name + '.req.json' })).document.checks,
      )
      .toMatchObject([
        { target: 'body', expected: '응답' },
        { target: 'hex', selector: '0:2', expected: 'FFFF' },
      ]);
    await client.getByRole('button', { name: '연결', exact: true }).click();
    await expect(client.locator('output')).toContainText('연결됨');
    await client.getByLabel('보낼 내용').fill('echo');
    await client.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(client.locator('ol')).toContainText('응답');
    await expect(client.locator('ol')).toContainText('↩ 1');
    await checkTab.click();
    const results = client.getByRole('region', { name: '검증 결과', exact: true });
    await expect(results).toContainText('통과 1 · 실패 1');
    await results.getByRole('button', { name: '실패만 보기' }).click();
    await expect(results.locator('td[data-value] .api-verdict-value')).toHaveText(['FFFF', 'EC9D']);
    await client.getByRole('button', { name: '끊기', exact: true }).click();
    await client.getByRole('button', { name: '변수·추출', exact: true }).click();
    const row = client.getByRole('table', { name: '응답 추출' }).locator('tbody tr').first();
    await row.getByLabel('출처', { exact: true }).selectOption('hex');
    await row.getByLabel('추출 식', { exact: true }).fill('0:3');
    await row.getByLabel('변수 이름', { exact: true }).fill('tcpFixtureBytes');
    await client.getByRole('button', { name: '저장', exact: true }).first().click();
    await client.getByRole('button', { name: '메시지', exact: true }).click();
    await client.getByRole('button', { name: '연결', exact: true }).click();
    await expect(client.locator('output')).toContainText('연결됨');
    await client.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(client.locator('ol')).toContainText('✓ tcpFixtureBytes');
    // A capture under a plain name does not hide the message it read from or the checked values.
    await expect(client.locator('ol')).toContainText('응답');
    await checkTab.click();
    await expect(
      results.locator('tbody tr').last().locator('td[data-value] .api-verdict-value'),
    ).toHaveText(['FFFF', 'EC9D']);
    const resolved = await invoke('api_resolve_preview', {
      root,
      path: name + '.req.json',
      environment: '',
      request: {},
      text: '{{tcpFixtureBytes}}',
    });
    expect(resolved.tokens[0].source).toBe('runtime');
    expect(resolved.tokens[0].value).toBe('EC9D91');
    await client.getByRole('button', { name: '끊기', exact: true }).click();
    console.log(
      'PASS creates a TCP request in the sidebar and exchanges a correlated message with a loopback mock',
    );
    await testRunnerTcp(page, root, (await status()).port);
  } finally {
    await invoke('api_tcp_close', { id });
  }
}
