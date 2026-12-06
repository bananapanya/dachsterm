import { expect, test } from '@playwright/test';

test('pasting curl into the URL can be cancelled or applied without sending', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-request.html');
  const input = page.getByTestId('api-url').getByRole('textbox');
  const method = page
    .getByRole('textbox', { name: '메서드', exact: true })
    .or(page.getByRole('combobox', { name: '메서드', exact: true }));
  const paste = async () => {
    await input.focus();
    await input.evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/plain', "curl -X PUT -H 'X-Source: clipboard' https://example.test/items");
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      );
    });
  };
  await paste();
  const dialog = page.getByRole('dialog', { name: 'curl 요청으로 바꾸기' });
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(method).not.toHaveValue('PUT');
  await paste();
  await dialog.getByRole('button', { name: '요청 바꾸기' }).click();
  await expect(method).toHaveValue('PUT');
  await expect(page.locator('[data-dirty=true]')).toBeVisible();
});
