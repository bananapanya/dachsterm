import { expect, test, type Page } from '@playwright/test';
import type { RequestData } from '../../src/features/api/request/model';

async function sentRows(page: Page) {
  const sends = () =>
    page.evaluate(() => {
      const fixture = (
        window as unknown as {
          requestFixture: { calls: { command: string; args: { request?: RequestData } }[] };
        }
      ).requestFixture;
      const calls = fixture.calls.filter((c) => c.command === 'api_send');
      return { count: calls.length, rows: calls.at(-1)?.args.request?.body?.rows ?? [] };
    });
  const before = await sends();
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect.poll(async () => (await sends()).count).toBe(before.count + 1);
  return (await sends()).rows;
}
test.beforeEach(async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-request.html');
  await page.getByRole('combobox', { name: '메서드', exact: true }).selectOption('POST');
  await page.getByRole('tab', { name: 'Body', exact: true }).click();
});

test('form values typed before keys stay local and ordered duplicate keys include explicit empty values', async ({
  page,
}) => {
  await page.getByRole('radio', { name: 'Form URL-encoded' }).check();
  const save = page.getByRole('button', { name: '저장', exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  const table = page.getByRole('table', { name: 'Form URL-encoded' });
  await table.getByLabel('1행 값').fill(' ');
  await expect(save).toBeDisabled();
  expect(await sentRows(page)).toEqual([]);
  await table.getByLabel('1행 이름').fill('tag');
  await table.getByLabel('2행 이름').fill('tag');
  await table.getByLabel('3행 값').fill('0');
  await table.getByLabel('3행 이름').fill('tag');
  await table.getByLabel('4행 이름').fill('skip');
  await table.getByLabel('4행 사용').uncheck();
  expect(await sentRows(page)).toEqual([
    { name: 'tag', value: ' ' },
    { name: 'tag', value: '' },
    { name: 'tag', value: '0' },
  ]);
  await table.getByRole('button', { name: '2행 삭제' }).click();
  expect(await sentRows(page)).toEqual([
    { name: 'tag', value: ' ' },
    { name: 'tag', value: '0' },
  ]);
});

test('multipart file needs a path and key, preserves keyboard editing and can switch back to text', async ({
  page,
}) => {
  await page.getByRole('radio', { name: 'Multipart' }).check();
  const save = page.getByRole('button', { name: '저장', exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  const table = page.getByRole('table', { name: 'Multipart' });
  const row = table.locator('tbody tr').first();
  await row.getByRole('combobox', { name: '파트 종류' }).selectOption('file');
  await row.getByLabel('1행 이름').fill('asset');
  await expect(save).toBeDisabled();
  expect(await sentRows(page)).toEqual([]);
  await row.getByRole('textbox', { name: '컬렉션 기준 파일 경로' }).fill('images/one.png');
  await expect(save).toBeEnabled();
  await page.getByRole('tab', { name: '검증', exact: true }).click();
  await page.getByRole('tab', { name: 'Body', exact: true }).click();
  await expect(row.getByRole('textbox', { name: '컬렉션 기준 파일 경로' })).toHaveValue(
    'images/one.png',
  );
  const second = table.locator('tbody tr').nth(1);
  await second.getByLabel('2행 이름').fill('asset');
  expect(await sentRows(page)).toEqual([
    { name: 'asset', value: '', file: 'images/one.png' },
    { name: 'asset', value: '' },
  ]);
  await row.getByRole('combobox', { name: '파트 종류' }).selectOption('text');
  await row.getByLabel('1행 값').pressSequentially('false');
  expect(await sentRows(page)).toEqual([
    { name: 'asset', value: 'false' },
    { name: 'asset', value: '' },
  ]);
});
