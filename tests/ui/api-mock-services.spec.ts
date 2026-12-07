import { expect, test } from '@playwright/test';

test('Mock services register without an existing collection and start the selected saved service', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&registry');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  const views = page.getByRole('tablist', { name: 'API 목록 보기' });
  await views.getByRole('tab', { name: '컬렉션' }).press('End');
  await expect(views.getByRole('tab', { name: 'Mock 서비스' })).toBeFocused();
  const registry = page.getByTestId('api-mock-services');
  await expect(registry).toContainText('등록된 Mock 서비스가 없습니다.');
  const create = registry.getByRole('button', { name: '새 서비스' });
  await create.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Mock 새 Mock' })).toBeVisible();
  const first = registry.getByRole('listitem', { name: '새 Mock', exact: true });
  await expect(first).toContainText('경로 1개');
  await expect(first).toContainText('자동 포트');
  await first.getByRole('button', { name: '시작' }).click();
  await expect(first).toContainText('http://127.0.0.1:31001');
  await expect(first).toContainText('실행 중');

  await registry.getByRole('textbox', { name: '서비스 이름' }).fill('정산');
  await create.click();
  const second = registry.getByRole('listitem', { name: '정산', exact: true });
  await second.getByRole('button', { name: '정산' }).click();
  const editor = page.locator('.api-mock-pane:visible');
  await editor.getByRole('spinbutton', { name: '수신 포트 (0은 자동)' }).fill('9081');
  await editor.getByRole('textbox', { name: '경로 패턴' }).fill('/orders');
  await expect(editor.getByLabel('서비스 주소')).toHaveText('http://127.0.0.1:9081/orders');
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect(second).toContainText(':9081');
  await second.getByRole('button', { name: '시작' }).click();
  await expect(registry.getByRole('alert')).toContainText('9081');
  await expect(second).toContainText('정지됨');
  await expect(first).toContainText('실행 중');
  await first.getByRole('button', { name: '정지' }).click();
  await expect(first).toContainText('정지됨');
  await expect(registry.getByRole('listitem')).toHaveCount(2);
});
