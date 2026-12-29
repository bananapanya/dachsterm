import { expect, test } from '@playwright/test';
import type { RequestData } from '../../src/features/api/request/model';
type Fixture = {
  requestFixture: {
    external(method: string): void;
    calls: {
      command: string;
      args: { request?: RequestData; document?: RequestData; secret?: string };
    }[];
  };
};
test.beforeEach(async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-request.html');
});
test('the query table follows the address and sends the edited request with a keyboard', async ({
  page,
}) => {
  const url = page.getByRole('textbox', { name: 'URL', exact: true });
  await expect(url).toBeVisible();
  await url.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('http://api.example.test/items/:id?k=one&k=two');
  await expect(page.getByLabel('2행 값')).toHaveValue('two');
  await page.getByLabel('1행 사용').uncheck();
  await page.getByLabel('2행 값').fill('three');
  await page.getByLabel('경로 매개변수 id').fill('a/b');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Fixture).requestFixture.calls.find((c) => c.command === 'api_send')
            ?.args.request?.url,
      ),
    )
    .toBe('http://api.example.test/items/a%2Fb?k=three');
  await expect(page.getByText('200 OK', { exact: false }).first()).toBeVisible();
});
test('Enter in the address sends the request once', async ({ page }) => {
  const url = page.getByRole('textbox', { name: 'URL', exact: true });
  await url.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('http://api.example.test/enter');
  await page.keyboard.press('Enter');
  await expect(page.getByText('200 OK', { exact: false }).first()).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as unknown as Fixture).requestFixture.calls
        .filter((c) => c.command === 'api_send')
        .map((c) => c.args.request?.url),
    ),
  ).toEqual(['http://api.example.test/enter']);
});
test('dirty edits survive focus reload and can be saved against the new revision', async ({
  page,
}) => {
  const method = page.getByRole('combobox', { name: '메서드' });
  await method.selectOption('POST');
  await page.evaluate(() => (window as unknown as Fixture).requestFixture.external('PATCH'));
  await expect(method).toHaveValue('POST');
  await page.getByRole('button', { name: '내 수정으로 저장' }).click();
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'false');
  await method.selectOption('PUT');
  await page.evaluate(() => (window as unknown as Fixture).requestFixture.external('DELETE'));
  await page.getByRole('button', { name: '디스크 버전 열기' }).click();
  await expect(method).toHaveValue('DELETE');
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'false');
});
test('the method menu lists standard verbs and accepts a saved or typed extension method', async ({
  page,
}) => {
  const method = page.getByRole('combobox', { name: '메서드', exact: true });
  await expect(method.locator('option')).toHaveText([
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'HEAD',
    'OPTIONS',
    '사용자 지정…',
  ]);
  const custom = page.getByRole('textbox', { name: '사용자 지정 메서드' });
  await page.evaluate(() => (window as unknown as Fixture).requestFixture.external('PROPFIND'));
  await expect(custom).toHaveValue('PROPFIND');
  await method.selectOption('GET');
  await expect(custom).toHaveCount(0);
  await method.selectOption({ label: '사용자 지정…' });
  await expect(custom).toBeFocused();
  await custom.pressSequentially('GET-INFO');
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Fixture).requestFixture.calls.find(
            (c) => c.command === 'api_request_save',
          )?.args.document?.method,
      ),
    )
    .toBe('GET-INFO');
});
test('a bearer credential stays out of saved request metadata', async ({ page }) => {
  await page.getByRole('tab', { name: 'Auth', exact: true }).click();
  await page.getByLabel('인증 방식').selectOption('bearer');
  await page.getByLabel('토큰', { exact: true }).fill('example-input');
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Fixture).requestFixture.calls.find(
            (c) => c.command === 'api_request_save',
          )?.args.document?.auth,
      ),
    )
    .toEqual({ type: 'bearer' });
  expect(
    await page.evaluate(() =>
      JSON.stringify(
        (window as unknown as Fixture).requestFixture.calls.find(
          (c) => c.command === 'api_request_save',
        )?.args,
      ),
    ),
  ).not.toContain('example-input');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Fixture).requestFixture.calls.find((c) => c.command === 'api_send')
            ?.args.secret,
      ),
    )
    .toBe('example-input');
});
test('a request can explicitly require TLS verification and return to the collection default', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?skipTls=1');
  await page.getByRole('tab', { name: '설정' }).click();
  const policy = page.getByLabel('TLS 인증서 검증');
  await expect(policy).toHaveValue('inherit');
  await expect(policy.locator('option:checked')).toHaveText('컬렉션 기본값 (검증 끄기)');
  const send = page.getByRole('button', { name: '보내기', exact: true });
  await policy.selectOption('true');
  await send.click();
  await policy.selectOption('inherit');
  await send.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as Fixture).requestFixture.calls
          .filter((c) => c.command === 'api_send')
          .map((c) => c.args.request?.settings?.verifyTls ?? 'inherit'),
      ),
    )
    .toEqual([true, 'inherit']);
});

test('SOAP editors select a version and save only the WS-Security secret reference', async ({
  page,
}) => {
  await page.getByRole('tab', { name: 'Body', exact: true }).click();
  await page.getByRole('radio', { name: 'SOAP', exact: true }).check();
  await expect(page.getByRole('tab', { name: 'Envelope', exact: true })).toBeVisible();
  await page.getByLabel('SOAP 버전').selectOption('1.2');
  await page.getByLabel('SOAPAction').fill('urn:catalog:quote');
  await page.getByRole('button', { name: 'WS-Security', exact: true }).click();
  await page.getByLabel('UsernameToken').selectOption('digest');
  await page.getByLabel('사용자 이름', { exact: true }).fill('test-user');
  await page.getByLabel('암호를 담은 비밀 변수 이름').fill('catalogPassword');
  await page.getByLabel('Timestamp').check();
  await page.keyboard.press('ControlOrMeta+s');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as Fixture).requestFixture.calls
          .filter((c) => ['api_send', 'api_request_save'].includes(c.command))
          .map((c) => (c.args.document ?? c.args.request)?.soap),
      ),
    )
    .toEqual(
      Array(2).fill({
        version: '1.2',
        action: 'urn:catalog:quote',
        security: 'digest',
        username: 'test-user',
        passwordVariable: 'catalogPassword',
        timestamp: true,
      }),
    );
});

test('request origin inherits the collection and environment and can explicitly use this PC', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?origin=web');
  const send = page.getByRole('button', { name: '보내기', exact: true });
  const env = page.getByRole('combobox', { name: '환경', exact: true });
  await expect(page.getByText('변수 환경', { exact: true })).toBeVisible();
  await expect(env.locator('option:checked')).toHaveText('선택 안 함');
  await send.click();
  await expect(page.getByText('스테이징 경유', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '타임라인' }).click();
  await expect(page.getByText('이름 해석', { exact: true })).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+e');
  await expect(env).toBeFocused();
  await env.selectOption('env:prod');
  await send.click();
  await expect(page.getByText('이름 해석', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '설정', exact: true }).click();
  await expect(page.getByRole('radio', { name: '직접 연결', exact: true })).toBeChecked();
  await page.getByRole('radio', { name: 'SSH 서버 경유' }).check();
  await page.getByRole('radio', { name: '직접 연결', exact: true }).check();
  await env.selectOption('');
  await send.click();
  await expect(page.getByText('이름 해석', { exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Fixture).requestFixture.calls.find(
            (c) => c.command === 'api_request_save',
          )?.args.document?.settings?.origin,
      ),
    )
    .toBe('local');
});

test('a deleted SSH origin blocks sending until the user selects an available origin', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?origin=removed');
  const send = page.getByRole('button', { name: '보내기', exact: true });
  await expect(send).toBeDisabled();
  // The code editor adds empty alerts of its own once it has loaded.
  await expect(page.getByRole('alert').filter({ hasText: 'removed' })).toBeVisible();
  await page.getByRole('radio', { name: 'SSH 서버 경유' }).check();
  await page.getByRole('button', { name: '세션 선택' }).click();
  await page.getByRole('button', { name: /스테이징.*연결됨/ }).click();
  await send.click();
  await expect(page.getByText('스테이징 경유')).toBeVisible();
});

test('HTTP version, response compression and proxy follow the request into Send and Save', async ({
  page,
}) => {
  await page.getByRole('tab', { name: '설정' }).click();
  await page.getByLabel('HTTP 버전').selectOption('http1');
  await page.getByLabel('압축 응답 요청').uncheck();
  await page.getByRole('combobox', { name: '프록시', exact: true }).selectOption('socks5');
  await page.getByLabel('프록시 호스트').fill('gateway.example');
  await page.getByLabel('프록시 암호 변수').fill('{{proxyPassword}}');
  await page.keyboard.press('ControlOrMeta+s');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as Fixture).requestFixture.calls
          .filter((c) => c.command === 'api_send' || c.command === 'api_request_save')
          .map((c) => (c.args.document ?? c.args.request)?.settings),
      ),
    )
    .toEqual(
      Array(2).fill({
        httpVersion: 'http1',
        compression: false,
        proxy: {
          kind: 'socks5',
          host: 'gateway.example',
          port: 1080,
          password: '{{proxyPassword}}',
        },
      }),
    );
});
