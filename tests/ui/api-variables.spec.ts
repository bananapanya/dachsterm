import { expect, test } from '@playwright/test';
import type { RequestData } from '../../src/features/api/request/model';

type Calls = {
  requestFixture: {
    calls: {
      command: string;
      args: { request?: RequestData; environment?: string; variables?: unknown[] };
    }[];
  };
};
test.beforeEach(async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-request.html?extract');
});
test('environment columns keep personal values separate and reveal a secret only on demand', async ({
  page,
}) => {
  await page.getByRole('combobox', { name: '환경', exact: true }).selectOption('edit');
  const pane = page.locator('.api-variable-pane');
  await expect(pane.getByRole('columnheader', { name: 'dev', exact: true })).toBeVisible();
  await expect(pane.getByRole('cell', { name: 'example.test' })).toBeVisible();
  const secretRow = pane.getByRole('row').filter({ has: page.getByLabel('2행 이름') });
  await expect(secretRow.getByLabel('값', { exact: true })).toHaveAttribute('type', 'password');
  await expect(secretRow.getByLabel('값', { exact: true })).toHaveValue('');
  await secretRow.getByRole('button', { name: '값 보이기' }).click();
  await expect(secretRow.getByLabel('값', { exact: true })).toHaveValue('fixture value');
  const sharedRow = pane.getByRole('row').filter({ has: page.getByLabel('1행 이름') });
  await sharedRow.getByRole('checkbox', { name: '개인 값' }).check();
  await sharedRow.getByRole('textbox', { name: '개인 값' }).fill('personal.test');
  await pane.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Calls).requestFixture.calls.find(
            (c) => c.command === 'api_variable_save',
          )?.args.variables,
      ),
    )
    .toEqual([
      { name: 'host', value: 'localhost', personal: 'personal.test' },
      { name: 'access', secret: true, hasSecret: true },
    ]);
});
test('request preview marks undefined variables and rules are passed to send in the selected environment', async ({
  page,
}) => {
  await page.getByRole('combobox', { name: '환경', exact: true }).selectOption('env:prod');
  const url = page.getByRole('textbox', { name: 'URL', exact: true });
  await url.focus();
  await url.press('ControlOrMeta+a');
  await page.keyboard.insertText('https://{{host}}/{{unknown}}');
  await expect(
    page.locator('.editor-variable-invalid').filter({ hasText: 'unknown' }),
  ).toBeVisible();
  await expect(page.locator('.editor-variable').filter({ hasText: 'host' })).toBeVisible();
  await page.getByRole('tab', { name: '변수·추출' }).click();
  await page.getByRole('button', { name: '추출 규칙 추가' }).click();
  await page.getByLabel('변수 이름', { exact: true }).fill('code');
  await page.getByLabel('출처', { exact: true }).selectOption('status');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Calls).requestFixture.calls.find((c) => c.command === 'api_send')
            ?.args.environment,
      ),
    )
    .toBe('prod');
  const args = await page.evaluate(
    () =>
      (window as unknown as Calls).requestFixture.calls.find((c) => c.command === 'api_send')?.args,
  );
  expect(args?.request?.extract).toEqual([
    { source: 'status', expression: '', name: 'code', scope: 'runtime' },
  ]);
  await page.getByRole('button', { name: '추출 실패 1건' }).click();
  await expect(page.getByRole('region', { name: '응답', exact: true })).toContainText('$.missing');
  await expect(page.getByRole('button', { name: '예제로 저장' })).toHaveCount(0);
  await page
    .getByRole('region', { name: '응답', exact: true })
    .getByRole('button', { name: '본문', exact: true })
    .click();
  await page.getByRole('treeitem').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '변수로 저장' }).click();
  await expect(page.getByLabel('추출 식').last()).toHaveValue('$');
});

test('template completion accepts a scope variable and imported JSON schemas validate editor text', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?schema');
  const address = page.getByRole('textbox', { name: 'URL', exact: true });
  await address.focus();
  await address.press('ControlOrMeta+a');
  await page.keyboard.insertText('http://');
  await address.pressSequentially('{{ho');
  // Monaco uses option on macOS and listitem on Windows for the same labelled suggestion.
  const option = page
    .getByRole('listbox', { name: 'Suggest' })
    .getByLabel('host, Variable', { exact: true });
  await expect(option).toBeVisible();
  await option.click();
  await expect(page.getByTestId('api-url').locator('.view-line')).toContainText('{{host}}');
  await page.getByRole('tab', { name: 'Body', exact: true }).click();
  await expect(
    page.locator('.api-body-editor .squiggly-warning, .api-body-editor .squiggly-error').first(),
  ).toBeVisible();
});
