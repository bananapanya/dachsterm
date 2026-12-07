import { expect, test } from '@playwright/test';
import type { Config } from '../../src/features/api/tcp/model';
import type { Source } from '../../src/lib/sourceLink';

test('the TCP form, record dialog and current environment values fit a narrow workspace', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 420 });
  await page.goto('/tests/ui/fixtures/api-request.html?tcp');
  const pane = page.locator('.tcp-pane');
  await expect(pane.getByRole('radio', { name: '직접 연결', exact: true })).toBeChecked();
  await expect(pane.getByRole('radio', { name: 'SSH 서버 경유' })).toBeVisible();
  await expect(pane.getByRole('list')).toContainText('주고받은 메시지');
  await pane.getByLabel('포트', { exact: true }).fill('8732');
  await expect(pane.getByRole('button', { name: '저장', exact: true }).first()).toBeEnabled();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(pane.getByRole('button', { name: '저장', exact: true }).first()).toBeDisabled();
  await pane.getByRole('button', { name: '연결 설정' }).focus();
  await page.keyboard.press('Enter');
  const settings = pane.getByRole('button', { name: '연결 설정' });
  await expect(settings).toHaveAttribute('aria-pressed', 'true');
  await pane.getByRole('button', { name: '전문 레이아웃 편집' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '저장' })).toBeInViewport();
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(pane.getByRole('button', { name: '전문 레이아웃 편집' })).toBeFocused();

  await page.goto('/tests/ui/fixtures/api-request.html');
  await page.getByRole('combobox', { name: '환경', exact: true }).selectOption('edit');
  const row = page.getByRole('row').filter({ has: page.getByLabel('1행 이름') });
  const value = row.getByRole('textbox', { name: '값', exact: true });
  await expect(value).toHaveValue('localhost');
  const rect = await value.boundingBox();
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(360);
});

test('TCP settings preserve a saved configuration, keyboard switches and frame-specific values', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?tcp&tcpConfigured');
  const pane = page.locator('.tcp-pane');
  const settings = pane.getByRole('button', { name: '연결 설정', exact: true });
  await settings.click();
  const connection = pane.getByRole('region', { name: '연결', exact: true });
  const framing = pane.getByRole('region', { name: '메시지 처리', exact: true });
  const mapping = pane.getByRole('region', { name: '전문 매핑', exact: true });
  const timeout = connection.getByLabel(/연결 시간 제한/);
  const tls = connection.getByLabel('TLS', { exact: true });
  const reconnect = connection.getByLabel('메시지마다 연결');
  await expect(tls).toBeChecked();
  await expect(reconnect).not.toBeChecked();
  await expect(timeout).toHaveValue('3500');
  await timeout.fill('');
  await tls.focus();
  await expect(timeout).toHaveValue('3500');
  await page.keyboard.press('Space');
  await expect(tls).not.toBeChecked();
  await reconnect.check();
  await timeout.fill('4500');
  await expect(framing.getByLabel('문자 인코딩')).toHaveValue('cp949');
  const kind = framing.getByLabel('메시지 경계');
  const width = framing.getByLabel('바이트 수');
  const format = framing.getByLabel('길이 헤더 형식');
  await expect(format).toHaveValue('ascii');
  await expect(width).toHaveValue('5');
  await expect(framing.getByLabel('길이에 헤더 포함')).toBeChecked();
  await format.selectOption('le');
  await expect(width.locator('option')).toHaveText(['2', '4']);
  await width.selectOption('4');
  await format.selectOption('ascii');
  await expect(width).toHaveValue('5');
  await kind.selectOption('delimiter');
  await expect(width).toHaveCount(0);
  await framing.getByLabel('구분자(HEX)').fill('0d0a');
  await kind.selectOption('fixed');
  await width.fill('64');
  await kind.selectOption('raw');
  await expect(width).toHaveCount(0);
  await expect(format).toHaveCount(0);
  await expect(framing.getByLabel('구분자(HEX)')).toHaveCount(0);
  await pane.getByRole('button', { name: '메시지', exact: true }).click();
  await settings.click();
  await kind.selectOption('fixed');
  await expect(width).toHaveValue('64');
  await kind.selectOption('length');
  await expect(width).toHaveValue('5');
  await kind.selectOption('delimiter');
  await expect(framing.getByLabel('구분자(HEX)')).toHaveValue('0d0a');
  await expect(mapping.getByLabel('보낼 전문 레이아웃')).toHaveValue('OrderOut');
  await expect(mapping.getByLabel('받을 전문 레이아웃')).toHaveValue('LegacyReceipt');
  await expect(mapping.getByLabel('응답 짝짓기 필드')).toHaveValue('orderId');
  await mapping.getByLabel('받을 전문 레이아웃').selectOption('OrderIn');
  await pane.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (
          window as unknown as {
            requestFixture: { calls: { command: string; args: { document?: { tcp?: Config } } }[] };
          }
        ).requestFixture.calls;
        return calls.filter((c) => c.command === 'api_request_save').at(-1)?.args.document?.tcp;
      }),
    )
    .toMatchObject({
      port: 7000,
      timeoutMs: 4500,
      tls: false,
      perMessage: true,
      framing: { kind: 'delimiter', hex: '0d0a' },
      encoding: 'cp949',
      sendLayout: 'OrderOut',
      receiveLayout: 'OrderIn',
      correlation: 'orderId',
    });
});

test('TCP opens on the chosen direct or SSH connection and waits for a session selection', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?tcp&tcpConfigured');
  const tcp = page.locator('.tcp-pane');
  const group = tcp.getByRole('group', { name: '연결 방식', exact: true });
  const connect = tcp.getByRole('button', { name: '연결', exact: true });
  const stop = tcp.getByRole('button', { name: '끊기', exact: true });
  await expect(group.getByRole('radio')).toHaveCount(2);
  await expect(group.getByRole('radio', { name: '직접 연결', exact: true })).toBeChecked();
  await connect.click();
  await stop.click();
  await group.getByRole('radio', { name: 'SSH 서버 경유', exact: true }).check();
  await expect(connect).toBeDisabled();
  await group.getByRole('button', { name: '세션 선택' }).click();
  await group.getByRole('button', { name: /스테이징.*연결됨/ }).click();
  await connect.click();
  await expect(stop).toBeEnabled();
  const observed = await page.evaluate(() => {
    const calls = (
      window as unknown as {
        requestFixture: {
          calls: { command: string; args: { id?: string; source?: Source; profileId?: string } }[];
        };
      }
    ).requestFixture.calls;
    return {
      connections: calls.filter((c) => c.command === 'api_tcp_open').map((c) => c.args.source),
      ssh: calls.find((c) => c.command === 'net_connect')?.args,
    };
  });
  expect(observed.ssh?.profileId).toBe('web');
  expect(observed.ssh?.id).toBeTruthy();
  expect(observed.connections).toEqual([
    { kind: 'local' },
    { kind: 'remote', connectionId: observed.ssh?.id },
  ]);
  await stop.click();
});

for (const width of [360, 1280]) {
  test(`TCP endpoint uses available space and explains an unavailable SSH profile at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.goto('/tests/ui/fixtures/api-request.html?tcp&tcpConfigured&origin=removed');
    const header = page.locator('.tcp-request-header');
    const host = header.getByRole('textbox', { name: '대상 호스트' });
    await host.fill('payments-reporting.internal.west-2.example.test');
    const hostBox = await host.boundingBox();
    const portBox = await header.getByRole('spinbutton', { name: '포트' }).boundingBox();
    const button = header.getByRole('button', { name: '연결', exact: true });
    const primaryBox = await button.boundingBox();
    expect(hostBox!.width).toBeGreaterThan(width === 360 ? 160 : 950);
    expect(hostBox!.x + hostBox!.width).toBeLessThanOrEqual(portBox!.x);
    expect(primaryBox!.x + primaryBox!.width).toBeLessThanOrEqual(width);
    expect(Math.abs(hostBox!.y - primaryBox!.y)).toBeLessThanOrEqual(1);
    await expect(button).toBeDisabled();
    await expect(header.getByRole('alert')).toContainText('removed');
    await header.getByRole('button', { name: '세션 선택' }).click();
    await expect(header.getByRole('button', { name: /스테이징.*연결됨/ })).toBeInViewport({
      ratio: 1,
    });
    await header.getByRole('button', { name: /스테이징.*연결됨/ }).click();
    await expect(header.getByRole('alert')).toHaveCount(0);
    await expect(button).toBeEnabled();
  });
}
