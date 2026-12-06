import { test, expect } from '@playwright/test';

for (const viewport of [
  { width: 360, height: 420 },
  { width: 1280, height: 800 },
]) {
  test(
    'review a replacement spec for a named collection at width ' + viewport.width,
    async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/tests/ui/fixtures/api-collections.html?tree');
      await page.getByRole('treeitem', { name: '주문', exact: true }).focus();
      await page.keyboard.press('Shift+F10');
      await page.getByRole('menuitem', { name: '스펙 다시 가져오기…' }).click();
      const dialog = page.getByRole('dialog', { name: '스펙 다시 가져오기…' });
      await expect(dialog).toContainText('업데이트할 컬렉션 · 주문');
      await expect(dialog).not.toContainText('/work/');
      await expect(dialog).not.toContainText('Postman');
      const preview = dialog.getByRole('button', { name: '변경 목록 보기' });
      await expect(preview).toBeDisabled();
      await dialog.getByRole('button', { name: '파일 선택' }).click();
      await expect(dialog).toContainText('inventory.yaml');
      await dialog.getByRole('button', { name: '붙여 넣기' }).click();
      const paste = dialog.getByRole('textbox', { name: '새 OpenAPI 또는 WSDL 원문' });
      const spec = '{"openapi":"3.1.0","paths":{}}';
      await paste.fill(spec);
      await dialog.getByRole('button', { name: 'URL', exact: true }).click();
      await dialog
        .getByRole('textbox', { name: '새 스펙 URL' })
        .fill('https://example.test/new.yaml');
      await dialog.getByRole('button', { name: '파일', exact: true }).click();
      await expect(dialog).toContainText('inventory.yaml');
      await dialog.getByRole('button', { name: '붙여 넣기' }).click();
      await expect(paste).toHaveValue(spec);
      await preview.click();
      await expect(dialog.getByRole('listitem')).toHaveCount(24);
      const apply = dialog.getByRole('button', { name: '변경 적용' });
      await expect(apply).toBeInViewport();
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
      await dialog.getByRole('button', { name: '입력으로 돌아가기' }).click();
      await expect(paste).toHaveValue(spec);
      await preview.click();
      await apply.click();
      await expect(dialog).toHaveCount(0);
      const calls = await page.evaluate(() => Reflect.get(window, 'apiExchangeCalls'));
      expect(calls[0]).toMatchObject({ command: 'api_exchange_read', args: { specOnly: true } });
      expect(calls.at(-1)).toMatchObject({
        command: 'api_exchange_reimport',
        args: { text: spec, root: '/work/주문', revision: 'r1' },
      });
    },
  );
}
