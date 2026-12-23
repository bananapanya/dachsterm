import { expect, test } from '@playwright/test';
import type { RequestData } from '../../src/features/api/request/model';

type Calls = {
  requestFixture: {
    calls: {
      command: string;
      args: {
        request?: RequestData;
        document?: RequestData;
        environment?: string;
        variables?: unknown[];
      };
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
  const extraction = page.getByRole('table', { name: '응답 추출' }).locator('tbody tr').first();
  await extraction.getByLabel('변수 이름', { exact: true }).fill('code');
  await extraction.getByLabel('출처', { exact: true }).selectOption('status');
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
  // A response that used a private value can be saved to a file but not kept as an example.
  await page.getByRole('button', { name: '응답 작업' }).click();
  await expect(page.getByRole('menuitem', { name: '받은 본문을 파일로 저장…' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '예제로 저장' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page
    .getByRole('region', { name: '응답', exact: true })
    .getByRole('button', { name: '본문', exact: true })
    .click();
  await page.getByRole('button', { name: '트리', exact: true }).click();
  await page.getByRole('treeitem').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '변수로 저장' }).click();
  await expect(page.getByLabel('추출 식').nth(1)).toHaveValue('$');
});

test('unfinished rows survive section changes without dirtying or reaching save and send', async ({
  page,
}) => {
  const vars = page.getByRole('tab', { name: '변수·추출' });
  const checks = page.getByRole('tab', { name: '검증', exact: true });
  const dirty = page.locator('[data-dirty]');
  await vars.click();
  const bindings = page.getByRole('table', { name: '요청 변수' });
  await bindings.getByLabel('1행 값').fill('false');
  await bindings.getByLabel('2행 적용 시점').selectOption('preRequest');
  await bindings.getByLabel('2행 값').fill('0');
  await page.getByLabel('변수 이름', { exact: true }).fill('unfinished');
  await checks.click();
  await page.getByRole('combobox', { name: '규칙 추가' }).selectOption('body');
  const rule = page.locator('.api-check-rule');
  await rule.getByRole('button', { name: '이름 지정' }).click();
  await rule.getByLabel('이름', { exact: true }).fill('empty body');
  await expect(dirty).toHaveAttribute('data-dirty', 'false');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const call = (command: string) =>
    page.evaluate(
      (n) =>
        (window as unknown as Calls).requestFixture.calls.filter((c) => c.command === n).at(-1)
          ?.args,
      command,
    );
  await expect.poll(() => call('api_send')).toBeDefined();
  const before = (await call('api_send'))?.request;
  for (const rows of [before?.extract, before?.variables, before?.preRequest, before?.checks])
    expect(rows ?? []).toEqual([]);
  await vars.click();
  await expect(bindings.getByLabel('1행 값')).toHaveValue('false');
  await expect(bindings.getByLabel('2행 값')).toHaveValue('0');
  await expect(bindings.getByLabel('2행 적용 시점')).toHaveValue('preRequest');
  await bindings.getByLabel('1행 이름').fill('flag');
  await bindings.getByLabel('2행 이름').fill('count');
  await bindings.getByLabel('3행 값').fill(' ');
  await bindings.getByLabel('3행 이름').fill('space');
  await checks.click();
  await expect(rule.getByLabel('이름', { exact: true })).toHaveValue('empty body');
  await expect(rule.getByLabel('검증 대상')).toHaveValue('body');
  await rule.getByLabel('비교 방식').selectOption('eq');
  await expect(page.locator('.api-check-rule')).toHaveCount(1);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(() => call('api_request_save')).toBeDefined();
  const saved = (await call('api_request_save'))?.document;
  expect(saved?.variables).toEqual([
    { name: 'flag', value: 'false' },
    { name: 'space', value: ' ' },
  ]);
  expect(saved?.preRequest).toEqual([{ name: 'count', value: '0' }]);
  expect(saved?.checks).toEqual([
    { target: 'body', op: 'eq', expected: '', selector: '', label: 'empty body' },
  ]);
  expect(saved?.extract ?? []).toEqual([]);
});

test('clearing a new rule removes it from dirty and the sent document', async ({ page }) => {
  await page.getByRole('tab', { name: '검증', exact: true }).click();
  await page.getByRole('combobox', { name: '규칙 추가' }).selectOption('status');
  const row = page.locator('.api-check-rule');
  await row.getByLabel('비교 방식').selectOption('eq');
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'false');
  await row.getByLabel('기대값').fill('200');
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'true');
  await row.getByLabel('기대값').fill('');
  await expect(row.getByLabel('검증 대상')).toHaveValue('status');
  await expect(page.locator('[data-dirty]')).toHaveAttribute('data-dirty', 'false');
  await row.getByRole('button', { name: '삭제' }).click();
  await expect(row).toHaveCount(0);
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
