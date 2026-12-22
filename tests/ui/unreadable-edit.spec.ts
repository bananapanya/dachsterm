import { expect, test } from '@playwright/test';

test('an edit whose record is damaged shows where its file is, and offers nothing else', async ({
  page,
}) => {
  const edit = {
    id: 'e',
    connectionId: '',
    profileId: '',
    uploadMode: 'ask',
    remote: 'working.txt',
    local: '/data/edits/e/working.txt',
    status: 'unreadable',
    message: '기록을 읽지 못했습니다.',
    connectionLive: false,
  };
  const others = { ...edit, id: 'o', profileId: 'another session', status: 'watching' };
  await page.addInitScript(
    (edits) => {
      window.__folderEdits = edits;
    },
    [edit, others],
  );
  await page.goto('/tests/ui/fixtures/folder-actions.html?tab=ftp&height=330');
  const row = page.locator('.edit-item');
  await expect(row).toHaveCount(1);
  await expect(row.getByText(edit.message)).toBeVisible();
  await expect(row.getByText(edit.local)).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
});
