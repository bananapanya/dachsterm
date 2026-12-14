import { expect, test } from '@playwright/test';

for (const protocol of ['telnet', 'serial', 'ssh']) {
  test(`detached ${protocol} shows a terminal and only offers files for SSH`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/tests/ui/fixtures/detached-terminal.html?detached=demo&protocol=${protocol}`);
    await expect(page.locator('.detached-grid .xterm')).toBeVisible();
    await page.locator('.toolbar-menu summary').click();
    const toggle = page.getByRole('button', { name: '원격 파일' });
    const panel = page.locator('.detached-grid .files');
    if (protocol === 'ssh') {
      await expect(panel).toBeVisible();
      await expect(page.locator('body')).toHaveAttribute('data-listed', 'true');
      await toggle.click();
      await expect(panel).toHaveCount(0);
    } else {
      await expect(toggle).toHaveCount(0);
      await expect(panel).toHaveCount(0);
      await expect(page.locator('.detached-grid')).toHaveClass(/files-hidden/);
      await expect(page.locator('body')).not.toHaveAttribute('data-listed', 'true');
    }
    expect(errors).toEqual([]);
  });
}
