import { expect, test } from '@playwright/test';

test('a file drop confirms the destination and conflict policy; cancelling leaves the queue alone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 440 });
  await page.goto('/tests/ui/fixtures/folder-actions.html?tab=ftp&height=330');
  const files = page.locator('.ftp-pane');
  await expect(files.locator('.file-row').first()).toBeVisible();
  const drop = () =>
    files.locator('.file-list').evaluate((list) => {
      const { left, top, width, height } = list.getBoundingClientRect();
      window.__dropFiles(['C:\\incoming\\orders.csv'], {
        x: (left + width / 2) * devicePixelRatio,
        y: (top + height / 2) * devicePixelRatio,
      });
    });
  const dialog = page.getByRole('dialog', { name: '드롭 전송 확인' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await drop();
  await expect(dialog).toContainText('/home/u');
  await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__folderActions.changes)).toEqual([]);
  await drop();
  await dialog.getByRole('combobox', { name: '전송 충돌 정책' }).selectOption('overwrite');
  await expect(dialog.locator('.transfer-policy-picker strong')).toBeVisible();
  await dialog.getByRole('button', { name: '큐에 추가' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__folderActions.changes)).toEqual([
    {
      id: 'connection-1',
      path: '/home/u',
      paths: ['C:\\incoming\\orders.csv'],
      mode: 'drop',
      conflict: 'overwrite',
    },
  ]);
  expect(errors).toEqual([]);
});

for (const width of [360, 800]) {
  test(`transfer queue status, keyboard, batch controls and result paging ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/tests/ui/fixtures/queue.html');
    const queue = page.getByRole('region', { name: '전송 큐' });
    await expect(queue.getByText('탐색 중', { exact: true })).toBeVisible();
    await expect(queue.getByRole('alert')).toHaveText('권한 오류 · 부분 파일 보존');
    await queue.getByRole('button', { name: '모두 선택', exact: true }).focus();
    await page.keyboard.press('Enter');
    await queue.getByRole('button', { name: '선택 일시정지' }).click();
    expect(await page.evaluate(() => window.__queueCalls.at(-1)?.args)).toMatchObject({
      action: 'pause',
      ids: ['job-0', 'job-1', 'job-2'],
    });
    await queue.getByRole('button', { name: '선택 재개 확인' }).click();
    expect(await page.evaluate(() => window.__queueCalls.at(-1)?.args)).toMatchObject({
      action: 'resume',
      ids: ['job-3', 'job-4', 'job-6'],
      connectionId: 'new-authenticated-connection',
      profileId: 'server',
    });
    await queue.getByRole('button', { name: '선택한 전송 취소' }).click();
    expect(await page.evaluate(() => window.__queueCalls.at(-1)?.args)).toMatchObject({
      action: 'cancel',
      ids: ['job-0', 'job-1', 'job-2', 'job-3', 'job-4'],
    });
    // Row actions other than pause or resume are in each row's menu.
    await queue
      .getByRole('button', { name: /전송 작업$/ })
      .nth(1)
      .click();
    await page.getByRole('menuitem', { name: '맨 앞으로' }).click();
    expect(await page.evaluate(() => window.__queueCalls.at(-1)?.args)).toMatchObject({
      action: 'first',
      ids: ['job-1'],
    });
    await queue
      .getByRole('button', { name: /전송 작업$/ })
      .first()
      .click();
    await page.getByRole('menuitem', { name: '파일별 결과' }).click();
    await expect(queue.getByText('/한글 폴더/중첩 폴더/동일한 파일.txt')).toBeVisible();
    await expect(queue.getByRole('button', { name: '다음 결과' })).toBeDisabled();
    await queue
      .getByRole('button', { name: /전송 작업$/ })
      .nth(5)
      .click();
    await page.getByRole('menuitem', { name: '기록 정리' }).click();
    expect(await page.evaluate(() => window.__queueCalls.at(-1))).toMatchObject({
      command: 'discard-confirm',
      args: { id: 'job-5' },
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
    await page.screenshot({
      path: `target/verification/transfer-queue-${width}.png`,
      fullPage: true,
    });
  });
}

for (const [width, height] of [
  [900, 330],
  [500, 510],
  [300, 550],
]) {
  test(`FTP file list and transfer actions remain reachable at ${width} by ${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: width + 320, height: height + 20 });
    await page.goto(`/tests/ui/fixtures/folder-actions.html?tab=ftp&transfer&height=${height}`);
    const files = page.locator('.ftp-pane .files');
    const row = files.locator('.transfer-item');
    await expect(row.locator('.transfer-name')).toHaveText('긴 주문 보고서.csv');
    const bounds = await files.evaluate((panel) => {
      const box = (s: string) => panel.querySelector(s)!.getBoundingClientRect();
      const head = box('.transfer-head');
      const tray = box('.transfer-tray');
      const list = box('.file-list');
      return {
        firstAction: head.bottom <= tray.bottom + 1 && head.top >= tray.top,
        list: list.height,
        overflow: panel.scrollHeight - panel.clientHeight,
        action: box('.transfer-action').height,
        menu: box('.transfer-more').width,
      };
    });
    expect(bounds.firstAction).toBe(true);
    expect(bounds.overflow).toBeLessThanOrEqual(1);
    expect(bounds.list).toBeGreaterThanOrEqual(40);
    expect(bounds.action).toBeGreaterThanOrEqual(28);
    expect(bounds.menu).toBeGreaterThanOrEqual(28);
    const columns = files.locator('.file-columns');
    const sort = files.getByRole('combobox', { name: '파일 정렬' });
    if (width >= 420) {
      await expect(sort).toBeHidden();
      const name = columns.getByRole('button', { name: /이름/ });
      await name.focus();
      await page.keyboard.press('Enter');
      await expect(name).toHaveAccessibleName('이름 내림차순');
      await expect(files.locator('.file-row').first()).toHaveAttribute('data-file-name', 'project');
      await name.click();
      await expect(files.locator('.file-row').first()).toHaveAttribute('data-file-name', 'my dir');
    } else {
      await expect(columns).toBeHidden();
      await sort.selectOption('name-reverse');
      await expect(files.locator('.file-row').first()).toHaveAttribute('data-file-name', 'project');
    }
    await files.locator('.file-row').first().click();
    await row.getByRole('button', { name: /전송 작업$/ }).focus();
    await page.keyboard.press('Delete');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: '전송 취소' })).toBeEnabled();
    await page.evaluate(() => {
      window.__folderTransfer!.status = 'completed';
    });
    await expect(menu.getByRole('menuitem', { name: '전송 취소' })).toBeDisabled();
    await expect(menu.getByRole('menuitem', { name: '기록 정리' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await files.locator('.transfer-preferences > summary').click();
    const conflict = files.getByRole('combobox', { name: '전송 충돌 정책' });
    await conflict.selectOption('overwrite');
    await expect(files.locator('.transfer-policy-picker strong')).toBeVisible();
    await files.locator('.transfer-preferences > summary').click();
    await expect(files.locator('.transfer-preferences > summary')).toContainText('덮어쓰기');
  });
}
