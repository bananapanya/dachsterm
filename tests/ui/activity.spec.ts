import { expect, test, type Page } from '@playwright/test';
import type { NewActivity } from '../../src/lib/activity';
import type {} from './fixtures/activity';

const entry = (title: string, extra: Partial<NewActivity> = {}): NewActivity => ({
  source: 'terminal',
  level: 'attention',
  title,
  body: '',
  ...extra,
});

const toggle = (page: Page) => page.locator('.status-bar .activity-toggle');
const list = (page: Page) => page.getByRole('region', { name: '활동' });
const report = (page: Page, value: NewActivity, read = false) =>
  page.evaluate(([e, r]) => window.__report(e, r), [value, read] as const);

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/ui/fixtures/activity.html');
});

test('shows a count only while something is unread', async ({ page }) => {
  await expect(page.locator('.status-bar')).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  await report(page, entry('배포 서버 — 완료'), true);
  await expect(toggle(page)).toHaveCount(0);
  await report(page, entry('배포 서버 — 입력 대기'));
  await report(page, entry('db — 터널 끊김', { source: 'tunnel', open: { kind: 'tunnels' } }));
  await expect(toggle(page)).toHaveText('활동2');
  await expect(toggle(page)).toHaveAttribute('aria-label', '활동 · 읽지 않음 2건');
  // The badge takes the theme's accent pair, not the selection color.
  const colors = await page.locator('.activity-count').evaluate((count) => {
    const probe = document.createElement('span');
    probe.style.background = 'var(--color-action-accent)';
    probe.style.color = 'var(--color-action-on-accent)';
    document.body.append(probe);
    const want = getComputedStyle(probe);
    const got = getComputedStyle(count);
    const pair = [
      [got.backgroundColor, want.backgroundColor],
      [got.color, want.color],
    ];
    probe.remove();
    return pair;
  });
  for (const [got, want] of colors) expect(got).toBe(want);
  expect(colors[0][0]).not.toBe('rgba(0, 0, 0, 0)');
});

test('lists the newest first and a row goes back to where it happened', async ({ page }) => {
  const open = { kind: 'tab', tab: { kind: 'session', tabId: 't1' } } as const;
  await report(page, entry('배포 서버 — 완료', { level: 'info' }), true);
  await report(page, entry('배포 서버 — 입력 대기', { body: '파일 수정 허용?', open }));
  await report(page, entry('웹 — 전송 실패', { level: 'error', source: 'transfer' }));
  await toggle(page).click();
  const rows = list(page).locator('.activity-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('웹 — 전송 실패');
  await expect(rows.nth(1)).toContainText('파일 수정 허용?');
  await expect(rows.nth(1)).toHaveAttribute(
    'aria-label',
    /^읽지 않음 · 확인 필요 · 배포 서버 — 입력 대기 · 파일 수정 허용\? · 방금 · /,
  );
  await expect(rows.nth(2)).not.toHaveClass(/unread/);

  await rows.nth(1).click();
  await expect(list(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__handoffs)).toEqual([open]);
  await expect(toggle(page)).toHaveAttribute('aria-label', '활동 · 읽지 않음 1건');

  await toggle(page).click();
  await list(page).getByRole('button', { name: '모두 읽음' }).click();
  await expect(list(page).locator('.activity-row.unread')).toHaveCount(0);
  // Nothing unread, but the open list stays until the user closes it.
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await expect(toggle(page)).toHaveCount(0);
});

test('the palette opens the list even with nothing unread', async ({ page }) => {
  await report(page, entry('배포 서버 — 완료'), true);
  await page.evaluate(() => window.__showActivity());
  await expect(list(page)).toBeFocused();
  await expect(list(page).locator('.activity-row')).toHaveCount(1);
  await list(page).getByRole('button', { name: '비우기' }).click();
  await expect(list(page)).toContainText('아직 기록된 활동이 없습니다');
  await page.getByRole('button', { name: '작업 영역' }).click();
  await expect(list(page)).toHaveCount(0);
});

test('the app offers it in the palette', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: '터널', exact: true })).toBeVisible();
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog', { name: '통합 검색' });
  await palette.getByRole('combobox', { name: '통합 검색어' }).fill('활동');
  await palette.getByRole('option', { name: /활동 보기/ }).click();
  await expect(list(page)).toContainText('아직 기록된 활동이 없습니다');
});

test('lists the usage limit crossing, reaching and reset once each, and opens the monitor', async ({
  page,
}) => {
  const resets = Date.now() + 3_600_000;
  const minute = 60_000;
  await page.evaluate((readings) => window.__limit(readings), [
    [50, resets, resets - 50 * minute],
    [91, resets, resets - 40 * minute],
    [95, resets, resets - 30 * minute],
    [100, resets, resets - 20 * minute],
    [100, resets, resets - 10 * minute],
    [null, resets, resets + minute],
  ] as [number | null, number, number][]);
  await expect(toggle(page)).toHaveText('활동3');
  await toggle(page).click();
  const rows = list(page).locator('.activity-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Claude Code 5시간 사용 한도 초기화');
  await expect(rows.nth(0)).toContainText('다시 사용할 수 있습니다.');
  await expect(rows.nth(1)).toContainText('Claude Code 5시간 사용 한도 도달');
  await expect(rows.nth(1)).toContainText('에 초기화');
  await expect(rows.nth(2)).toContainText('Claude Code 5시간 사용 한도 90% 넘음');
  await expect(rows.nth(2)).toContainText('91% 사용');
  await expect(rows.nth(1)).toHaveAttribute('aria-label', /^읽지 않음 · 오류 · /);
  await expect(rows.nth(2)).toHaveAttribute('aria-label', /^읽지 않음 · 확인 필요 · /);
  await rows.nth(1).click();
  expect(await page.evaluate(() => window.__handoffs)).toEqual([{ kind: 'agentMonitor' }]);
});
