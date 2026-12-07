import { expect, test, type Page } from '@playwright/test';
import type { Config, Layout } from '../../src/features/api/tcp/model';

type Call = {
  command: string;
  args: {
    config?: Partial<Config>;
    mode?: string;
    value?: unknown;
    fields?: Layout['fields'];
    listener?: boolean;
    document?: { tcp?: Config };
  };
};
const fixture = '/tests/ui/fixtures/api-request.html?tcp&tcpWorkbench';
const calls = (page: Page, name: string) =>
  page.evaluate(
    (command) =>
      (window as unknown as { requestFixture: { calls: Call[] } }).requestFixture.calls.filter(
        (c) => c.command === command,
      ),
    name,
  );
const panel = (page: Page) => page.locator('.pane-cell .tcp-pane');
const compose = (page: Page) =>
  panel(page).getByRole('region', { name: '메시지 작성', exact: true });
const preview = (page: Page) =>
  panel(page).getByRole('region', { name: '전송 바이트 미리보기', exact: true });
const tab = (page: Page, name: string) =>
  panel(page).locator('nav').getByRole('button', { name, exact: true });

test('the layout dialog fits a short record and keeps its footer visible in a low window', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto(fixture);
  await tab(page, '연결 설정').click();
  await panel(page).getByRole('button', { name: '전문 레이아웃 편집' }).click();
  const dialog = page.getByRole('dialog', { name: '전문 레이아웃 편집' });
  await dialog.locator('.tcp-layout-heading select').selectOption('OrderOut');
  const save = dialog.getByRole('button', { name: '저장', exact: true });
  const spacing = await save.evaluate((el) => {
    const modal = el.closest('dialog')!;
    const footer = el.closest('.form-actions')!;
    return {
      below: modal.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
      padding:
        parseFloat(getComputedStyle(footer).paddingBottom) +
        parseFloat(getComputedStyle(modal).borderBottomWidth),
    };
  });
  expect(spacing.below).toBeLessThanOrEqual(spacing.padding + 1);
  await page.setViewportSize({ width: 360, height: 420 });
  await expect(save).toBeInViewport({ ratio: 1 });
  const bounds = await dialog.evaluate((el) => ({
    top: el.getBoundingClientRect().top,
    bottom: el.getBoundingClientRect().bottom,
    viewport: window.innerHeight,
    scrolling:
      el.querySelector('.dialog-body')!.scrollHeight >
      el.querySelector('.dialog-body')!.clientHeight,
  }));
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewport);
  expect(bounds.scrolling).toBe(true);
});

test('text, HEX and layout previews follow each draft and template without a live connection', async ({
  page,
}) => {
  await page.goto(fixture);
  const editor = compose(page),
    wire = preview(page),
    input = editor.getByLabel('보낼 내용'),
    mode = editor.getByLabel('보낼 형식'),
    templates = editor.getByLabel('메시지 템플릿');
  const hex = wire.getByLabel('HEX 덤프');
  await expect(editor.getByRole('button', { name: '보내기', exact: true })).toBeDisabled();
  await templates.selectOption('Inventory ping');
  await expect(input).toHaveValue('PING');
  await expect(hex).toContainText(/50\s*49\s*4E\s*47\s*0D\s*0A/i);
  await expect(wire.getByRole('alert')).toContainText('송신 레이아웃');
  await input.fill('EDIT');
  await expect(templates).toHaveValue('');
  await templates.selectOption('Inventory ping');
  await expect(input).toHaveValue('PING');
  await input.fill('CHECK');
  await mode.selectOption('hex');
  await input.fill('4A F');
  await expect(wire.getByRole('alert')).toContainText('두 자리 16진수');
  await expect(hex).toHaveCount(0);
  await tab(page, '연결 설정').click();
  await tab(page, '메시지').click();
  await expect(input).toHaveValue('4A F');
  await input.fill('4A FF');
  await expect(hex).toContainText(/4A\s*FF\s*0D\s*0A/i);
  await mode.selectOption('text');
  await expect(input).toHaveValue('CHECK');
  await templates.selectOption('Inventory order');
  await expect(mode).toHaveValue('layout');
  const qty = editor.getByLabel(/qty/);
  await expect(qty).toHaveValue('7');
  await qty.fill('2');
  await expect(templates).toHaveValue('');
  await expect(hex).toContainText(/53\s*41\s*4C\s*45\s*30\s*32\s*0D\s*0A/i);
  await expect(
    wire.getByRole('table', { name: '전문 필드' }).getByRole('row', { name: 'qty 2' }),
  ).toBeVisible();
  await editor.locator('summary').filter({ hasText: '템플릿 저장' }).click();
  await editor.getByRole('textbox', { name: '이름', exact: true }).fill('Second order');
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await templates.selectOption('Inventory ping');
  await templates.selectOption('Second order');
  await expect(qty).toHaveValue('2');
  await tab(page, '검증').click();
  await tab(page, '메시지').click();
  await expect(qty).toHaveValue('2');
  await expect
    .poll(async () => (await calls(page, 'api_tcp_preview')).at(-1)?.args)
    .toMatchObject({
      config: { encoding: 'utf8', framing: { kind: 'delimiter', hex: '0d0a' } },
      mode: 'layout',
      value: { account: 'SALE', qty: '2' },
    });
  await expect.poll(async () => (await calls(page, 'api_tcp_open')).length).toBe(0);
  expect(await calls(page, 'api_tcp_write')).toHaveLength(0);
  await panel(page)
    .locator('.tcp-request-heading')
    .getByRole('button', { name: '저장', exact: true })
    .click();
  expect(
    (await calls(page, 'api_request_save')).at(-1)?.args.document?.tcp?.templates,
  ).toContainEqual({
    name: 'Second order',
    mode: 'layout',
    content: JSON.stringify({ account: 'SALE', qty: '2' }),
  });
});

test('a connected sender waits for a valid literal but preserves unresolved template variables', async ({
  page,
}) => {
  await page.goto(fixture);
  const tcp = panel(page),
    editor = compose(page),
    wire = preview(page),
    input = editor.getByLabel('보낼 내용'),
    send = editor.getByRole('button', { name: '보내기', exact: true });
  await tcp.getByRole('button', { name: '연결', exact: true }).click();
  await editor.getByLabel('보낼 형식').selectOption('hex');
  await editor.locator('summary').filter({ hasText: '템플릿 저장' }).click();
  await editor.getByRole('textbox', { name: '이름', exact: true }).fill('Variable packet');
  const save = editor.getByRole('button', { name: '저장', exact: true });
  await input.fill('4F 4B');
  await expect(wire.getByRole('alert')).toContainText('송신 레이아웃');
  await expect(send).toBeEnabled();
  await expect(save).toBeEnabled();
  await input.fill('GG');
  await expect(wire.getByRole('alert')).toContainText('두 자리 16진수');
  await expect(send).toBeDisabled();
  await expect(save).toBeDisabled();
  await input.fill('{{messageHex}}');
  await expect(wire.getByText(/변수 참조는 전송 시 치환/)).toBeVisible();
  await expect(wire.getByRole('alert')).toContainText('두 자리 16진수');
  await expect(send).toBeEnabled();
  await save.click();
  await expect(editor.getByLabel('메시지 템플릿')).toHaveValue('Variable packet');
  expect(await calls(page, 'api_tcp_write')).toHaveLength(0);
  await tcp.getByRole('button', { name: '끊기', exact: true }).click();
});

for (const width of [360, 1280]) {
  test(`TCP pane fills the workspace and composes beside or above the preview at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(fixture);
    const tcp = panel(page),
      editor = compose(page),
      wire = preview(page);
    await editor.getByLabel('보낼 내용').fill('PING');
    await expect(wire.getByLabel('HEX 덤프')).toContainText(/50\s*49/i);
    const cell = tcp.locator('..');
    const container = await cell.boundingBox(),
      pane = await tcp.boundingBox();
    expect(Math.abs(container!.width - pane!.width)).toBeLessThanOrEqual(1);
    const input = await editor.getByLabel('보낼 내용').boundingBox(),
      bytes = await wire.boundingBox();
    if (width === 360) expect(bytes!.y).toBeGreaterThanOrEqual(input!.y + input!.height);
    else expect(bytes!.x).toBeGreaterThanOrEqual(input!.x + input!.width);
    expect(await tcp.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(bytes!.x + bytes!.width).toBeLessThanOrEqual(container!.x + container!.width + 1);
  });
}

test('a new nested layout can be saved from a narrow dialog and used for mapping', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await page.goto(fixture);
  await tab(page, '연결 설정').click();
  const tcp = panel(page),
    open = tcp.getByRole('button', { name: '전문 레이아웃 편집' });
  await open.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '레이아웃 이름', exact: true }).fill('OrderLines');
  await dialog.getByLabel('이름', { exact: true }).nth(0).fill('count');
  await dialog.getByLabel('필드 형식').first().selectOption('number');
  await dialog.getByLabel('이름', { exact: true }).nth(1).fill('items');
  await dialog.getByRole('button', { name: '필드 위로 이동' }).nth(1).click();
  await expect(dialog.getByLabel('이름', { exact: true }).first()).toHaveValue('items');
  await dialog.getByRole('button', { name: '필드 아래로 이동' }).first().click();
  await expect(dialog.getByLabel('이름', { exact: true }).first()).toHaveValue('count');
  await dialog.getByLabel('필드 형식').nth(1).selectOption('group');
  await dialog.getByLabel('건수 필드').selectOption('count');
  const group = dialog.getByRole('group', { name: 'items' });
  await group.getByLabel('이름', { exact: true }).fill('sku');
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const save = dialog.getByRole('button', { name: '저장', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await tcp.getByLabel('보낼 전문 레이아웃').selectOption('OrderLines');
  expect((await calls(page, 'api_tcp_layout_save')).at(-1)?.args.fields).toMatchObject([
    { name: 'count', kind: 'number' },
    { name: 'items', kind: 'group', countField: 'count', fields: [{ name: 'sku', kind: 'text' }] },
  ]);
});

test('TCP mock rules and client traffic remain available next to preview editing', async ({
  page,
}) => {
  await page.goto(fixture);
  const tcp = panel(page);
  await tab(page, 'TCP Mock').click();
  const header = tcp.locator('.tcp-request-header');
  await expect(header.getByLabel('수신 주소')).toHaveValue('127.0.0.1');
  await expect(header.getByLabel('수신 주소')).not.toBeEditable();
  await expect(header.getByRole('radio')).toHaveCount(0);
  await header.getByLabel('수신 포트').fill('0');
  const rule = tcp.locator('.tcp-mock-rule').first();
  await rule.getByRole('combobox', { name: '조건', exact: true }).selectOption('field');
  await rule.getByRole('textbox', { name: '전문 필드', exact: true }).fill('account');
  await rule.getByLabel('조건 값').fill('SALE');
  await rule.getByLabel('응답 형식').selectOption('hex');
  await rule.getByLabel('응답', { exact: true }).fill('50 4F 4E 47');
  await tcp.getByRole('button', { name: 'Mock 시작' }).click();
  await expect(header.getByLabel('수신 포트')).toHaveValue('7000');
  await expect(header.getByRole('status')).toHaveText('127.0.0.1:7000에서 수신 대기 중');
  await expect(tcp.locator('.tcp-mock-rule')).toHaveCount(1);
  await expect(header.getByRole('button', { name: 'Mock 중지' })).toHaveCount(1);
  await expect
    .poll(async () => (await calls(page, 'api_tcp_open')).at(-1)?.args)
    .toMatchObject({
      listener: true,
      config: {
        rules: [
          { kind: 'field', field: 'account', pattern: 'SALE', mode: 'hex', value: '50 4F 4E 47' },
        ],
      },
    });
  await tcp.getByRole('button', { name: 'Mock 중지', exact: true }).click();
  await tab(page, '검증').click();
  await tcp.getByRole('combobox', { name: '규칙 추가' }).selectOption('hex');
  const check = tcp.locator('.api-check-rule');
  await check.getByLabel('이름 또는 경로').fill('0:4');
  await check.getByLabel('비교 방식').selectOption('eq');
  await check.getByLabel('기대값').fill('504F4E47');
  await expect(tcp.getByRole('table', { name: '요청 변수', exact: true })).toHaveCount(0);
  await tab(page, '변수·추출').click();
  await expect(tcp.getByRole('table', { name: '요청 변수', exact: true })).toBeVisible();
  await expect(tcp.getByRole('table', { name: '응답 추출', exact: true })).toBeVisible();
  await tab(page, '메시지').click();
  await expect(header.getByLabel('대상 호스트')).toHaveValue('orders.internal.example.test');
  await header.getByLabel('포트', { exact: true }).fill('7000');
  await tcp.getByRole('button', { name: '연결', exact: true }).click();
  await tab(page, 'TCP Mock').click();
  await expect(header.getByRole('button', { name: '끊기', exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Mock 중지' })).toHaveCount(0);
  await tab(page, '메시지').click();
  await compose(page).getByLabel('보낼 내용').fill('PING');
  await compose(page).getByRole('button', { name: '보내기', exact: true }).click();
  const log = tcp.locator('.tcp-log');
  await expect(log).toContainText('PING');
  await expect(log).toContainText('PONG');
  await expect(log).toContainText('↩ 1');
  expect((await calls(page, 'api_tcp_write')).at(-1)?.args).toMatchObject({
    mode: 'text',
    value: 'PING',
    checks: [
      expect.objectContaining({ target: 'hex', selector: '0:4', op: 'eq', expected: '504F4E47' }),
    ],
  });
  await tcp.getByRole('button', { name: '끊기', exact: true }).click();
});
