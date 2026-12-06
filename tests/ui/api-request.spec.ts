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
test('dirty edits survive focus reload and can be saved against the new revision', async ({
  page,
}) => {
  const method = page.getByRole('combobox', { name: '메서드' });
  await method.fill('POST');
  await page.evaluate(() => (window as unknown as Fixture).requestFixture.external('PATCH'));
  await expect(method).toHaveValue('POST');
  await page.getByRole('button', { name: '내 수정으로 저장' }).click();
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'false');
  await method.fill('PUT');
  await page.evaluate(() => (window as unknown as Fixture).requestFixture.external('DELETE'));
  await page.getByRole('button', { name: '디스크 버전 열기' }).click();
  await expect(method).toHaveValue('DELETE');
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'false');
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
