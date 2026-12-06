import { testRunnerTcp } from './test-api-runner-tcp.mjs';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';

export async function testApiTcp(page, root) {
  const invoke = (name, args) =>
    page.evaluate(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a), [name, args]);
  const id = randomUUID();
  const name = 'TCP echo';
  await page.getByRole('treeitem').filter({ hasText: '주문 모음' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '새 TCP 요청', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: '만들기', exact: true }).click();
  const client = page.locator('.tcp-pane').filter({ hasText: name });
  await expect(client).toBeVisible();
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
    await client.getByRole('button', { name: '저장', exact: true }).first().click();
    await client.getByRole('button', { name: '연결', exact: true }).click();
    await expect(client.locator('output')).toContainText('연결됨');
    await client.getByLabel('보낼 내용').fill('echo');
    await client.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(client.locator('ol')).toContainText('응답');
    await expect(client.locator('ol')).toContainText('↩ 1');
    await client.getByRole('button', { name: '끊기', exact: true }).click();
    await client.getByRole('button', { name: '검증', exact: true }).click();
    await client.getByRole('button', { name: '추출 규칙 추가', exact: true }).click();
    await client.getByLabel('출처', { exact: true }).selectOption('hex');
    await client.getByLabel('추출 식', { exact: true }).fill('0:3');
    await client.getByLabel('변수 이름', { exact: true }).fill('tcpFixtureBytes');
    await client.getByRole('button', { name: '저장', exact: true }).first().click();
    await client.getByRole('button', { name: '메시지', exact: true }).click();
    await client.getByRole('button', { name: '연결', exact: true }).click();
    await expect(client.locator('output')).toContainText('연결됨');
    await client.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(client.locator('ol')).toContainText('✓ tcpFixtureBytes');
    await expect(client.locator('ol')).not.toContainText('응답');
    const resolved = await invoke('api_resolve_preview', {
      root,
      path: name + '.req.json',
      environment: '',
      request: {},
      text: '{{tcpFixtureBytes}}',
    });
    expect(resolved.tokens[0].source).toBe('runtime');
    expect(resolved.tokens[0].value).toBe('••••');
    await client.getByRole('button', { name: '끊기', exact: true }).click();
    console.log(
      'PASS creates a TCP request in the sidebar and exchanges a correlated message with a loopback mock',
    );
    await testRunnerTcp(page, root, (await status()).port);
  } finally {
    await invoke('api_tcp_close', { id });
  }
}
