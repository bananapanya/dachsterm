import { expect, test } from '@playwright/test';
import type {} from './fixtures/file-search';

// The app's macOS view is WebKit, where a checkbox given the inputs' full width inside a label
// that sizes to its content came out 0 pixels wide: the search options could not be seen.
// playwright.config.ts runs this file in WebKit, on macOS only.

test("the search tab's options are checkboxes one can see and check in WebKit", async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/file-search.html?tab=ssh');
  await page.locator('.file-row[data-file-name="src"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '이 폴더에서 찾기…', exact: true }).click();
  const pane = page.getByRole('region', { name: '찾기' });
  await pane
    .getByRole('group', { name: '찾는 방식' })
    .getByRole('button', { name: '내용' })
    .click();
  await pane.getByText('옵션').click();
  for (const name of ['대소문자 구분', '정규식', '숨김·무시된 파일 포함']) {
    const box = pane.getByLabel(name);
    expect((await box.boundingBox())?.width ?? 0, name).toBeGreaterThan(0);
    await box.check();
    await expect(box).toBeChecked();
  }
});
