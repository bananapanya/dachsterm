import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/agent-monitor';

const open = async (page: Page, theme = 'github-dark', more = '') => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(`/tests/ui/fixtures/agent-monitor.html?theme=${theme}${more}`);
  await expect(page.locator('canvas')).toBeVisible();
  return errors;
};

/** Distinct colors in the canvas: a blank or single-color canvas has one or two. */
const colors = (page: Page) =>
  page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97)
      seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  });

test('draws every zone from a snapshot in light and dark themes', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  for (const theme of ['github-dark', 'pms-retro-light']) {
    const errors = await open(page, theme);
    await expect(page.locator('.sr-only')).toContainText('dachsterm-2 waiting 47%');
    await expect.poll(() => colors(page)).toBeGreaterThan(40);
    expect(errors).toEqual([]);
  }
});

test('selects with the keyboard and survives sessions leaving and a small window', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await page.evaluate(() => {
    const next = window.__sampleSnapshot(Date.now());
    window.__setSnapshot({ ...next, sessions: next.sessions.slice(2) });
  });
  await expect(page.locator('.sr-only')).not.toContainText('dachsterm');
  await page.evaluate(() =>
    window.__setSnapshot({ ...window.__sampleSnapshot(Date.now()), sessions: [] }),
  );
  await page.setViewportSize({ width: 420, height: 300 });
  // eslint-disable-next-line no-restricted-properties -- checks that nothing happens, which no condition can wait for
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test('draws what fits in a small window instead of asking for a larger one', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  // Short and wide, narrow and tall, and smaller than every zone but the context.
  for (const [width, height] of [
    [1400, 300],
    [420, 700],
    [420, 300],
    [260, 150],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => colors(page), { message: `${width}x${height}` }).toBeGreaterThan(40);
  }
  // A session in the context zone is still selected by a click.
  await page.setViewportSize({ width: 420, height: 300 });
  // The canvas of the size before has colors too: wait for the new one, where the click lands.
  await expect
    .poll(() => page.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width))
    .toBe(420);
  await expect.poll(() => colors(page)).toBeGreaterThan(40);
  await page.locator('canvas').click({ position: { x: 300, y: 150 }, button: 'right' });
  await expect(page.getByRole('menu', { name: '세션 메뉴' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('reaches every session when there are more than fit', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  const total = 40;
  await page.evaluate((count) => {
    const next = window.__sampleSnapshot(Date.now());
    const sessions = Array.from({ length: count }, (_, i) => {
      const id = { key: `local/n${i}`, sessionId: `n${i}`, machine: 'local' };
      return { ...next.sessions[i % 4], ...id, name: `many-${i}` };
    });
    window.__setSnapshot({ ...next, sessions, conflicts: [] });
  }, total);
  await expect(page.locator('.sr-only')).toContainText(`many-${total - 1}`);
  const canvas = page.locator('canvas');
  const menu = page.getByRole('menu', { name: '세션 메뉴' });
  const review = menu.getByRole('menuitem', { name: /이 세션의 변경 검토/ });
  const box = (await canvas.boundingBox())!;
  // The bottom table row shows another session once the last one is selected: what a click picks
  // follows what the table scrolled to.
  const rowOfTable = async () => {
    await page.mouse.click(box.x + 120, box.y + 841, { button: 'right' });
    await review.click();
    return page.evaluate(() => window.__reviewed.at(-1)?.name);
  };
  await expect.poll(() => colors(page)).toBeGreaterThan(40);
  const before = await rowOfTable();
  // A click before the table is drawn again would pick, and go back to, the row it showed.
  const drawn = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
    });
  await expect(async () => {
    await canvas.focus();
    await page.keyboard.press('End');
    await drawn();
    expect(await rowOfTable()).toBe(`many-${total - 1}`);
  }).toPass();
  expect(before).not.toBe(`many-${total - 1}`);
  expect(errors).toEqual([]);
});

test('opens a session menu from the keyboard and from a right click', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  const menu = page.getByRole('menu', { name: '세션 메뉴' });
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '폴더 경로 복사' })).toBeVisible();
  // Only the last session, on the SSH server, has a tab in the fixture.
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '이 폴더에서 터미널 열기' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // End and Home go to the last and first session; the arrows wrap around.
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The keys above work before the first frame; a click finds characters only once one is drawn.
  await expect.poll(() => colors(page)).toBeGreaterThan(40);
  // A character in the play zone, whose first one sits at an eighth of the width.
  const box = (await page.locator('canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 8 + 30, box.y + 95, { button: 'right' });
  await expect(menu.getByRole('menuitem', { name: '세션 ID 복사' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('lists ended sessions under the table and continues one in its folder', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page, 'github-dark', '&ended');
  const summary = page.locator('.sr-only');
  await expect(summary).toContainText('old-feature ended, gone-app ended, notes ended');
  // A session running again and one older than a week are not rows.
  await expect(summary).not.toContainText('again ended');
  await expect(summary).not.toContainText('too-old');
  const menu = page.getByRole('menu', { name: '세션 메뉴' });
  const resume = menu.getByRole('menuitem', { name: /이 세션 이어서/ });
  const canvas = page.locator('canvas');
  await canvas.focus();
  // Four running sessions come first; the ended ones follow, newest first.
  await page.keyboard.press('Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+F10');
  await expect(resume).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: '세션 ID 복사' })).toBeVisible();
  await resume.click();
  expect(await page.evaluate(() => window.__resumed)).toEqual([
    {
      machine: 'local',
      folder: 'E:/Work/old-feature',
      line: 'claude --resume 0f8e5f8c-3a6b-4c1e-9d2a-000000000001',
    },
  ]);
  // The server's folder is gone: nothing opens, and the menu says why.
  await canvas.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+F10');
  await expect(resume).toBeDisabled();
  await expect(resume).toContainText('폴더가 없어 이어 할 수 없습니다: /srv/gone-app');
  await page.keyboard.press('Escape');
  // The last one, in WSL: the fixture finds no shell there, and the screen tells.
  await canvas.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+F10');
  await resume.click();
  await expect(page.locator('.agent-monitor-note')).toHaveText('no shell of wsl:Ubuntu-24.04');
  expect(await page.evaluate(() => window.__resumed.length)).toBe(1);
  // A session that runs again leaves the rows at the next read; the selection stays in range.
  await page.evaluate(() => {
    const next = window.__sampleSnapshot(Date.now());
    const [first] = next.ended;
    const running = {
      ...next.sessions[0],
      key: `local/${first.sessionId}`,
      sessionId: first.sessionId,
    };
    window.__setSnapshot({ ...next, sessions: [...next.sessions, running] });
  });
  await expect(summary).not.toContainText('old-feature ended');
  await expect(summary).toContainText('gone-app ended, notes ended');
  // eslint-disable-next-line no-restricted-properties -- checks that nothing happens, which no condition can wait for
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test('shows Codex sessions beside Claude Code ones and continues an ended one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  for (const theme of ['github-dark', 'pms-retro-light']) {
    const errors = await open(page, theme, '&ended&codex');
    const summary = page.locator('.sr-only');
    await expect(summary).toContainText('pocket-api working 25%');
    await expect(summary).toContainText('pocket-web ended, old-feature ended');
    await expect.poll(() => colors(page)).toBeGreaterThan(40);
    expect(errors).toEqual([]);
  }
  const menu = page.getByRole('menu', { name: '세션 메뉴' });
  const canvas = page.locator('canvas');
  await canvas.focus();
  // The Codex session is the fifth running one: its menu has the session's own items.
  await page.keyboard.press('Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '세션 ID 복사' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: '폴더 경로 복사' })).toBeVisible();
  await page.keyboard.press('Escape');
  // The ended Codex session, the newest ended row, continues with Codex in its folder.
  await canvas.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+F10');
  await menu.getByRole('menuitem', { name: /이 세션 이어서/ }).click();
  expect(await page.evaluate(() => window.__resumed)).toEqual([
    {
      machine: 'local',
      folder: 'E:/Work/pocket-web',
      line: 'codex resume 0f8e5f8c-3a6b-4c1e-9d2a-000000000006',
    },
  ]);
});

test("reviews a running session's changes in its folder, or says why it cannot", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  const menu = page.getByRole('menu', { name: '세션 메뉴' });
  const review = menu.getByRole('menuitem', { name: /이 세션의 변경 검토/ });
  const canvas = page.locator('canvas');
  await canvas.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+F10');
  await review.click();
  expect(await page.evaluate(() => window.__reviewed)).toEqual([
    {
      machine: 'local',
      program: 'claude',
      sessionId: 'a1',
      name: 'dachsterm',
      cwd: 'E:/Work/dachsterm',
    },
  ]);
  // A server whose tab is gone: the item stays, saying why nothing opens.
  await page.evaluate(() => {
    const next = window.__sampleSnapshot(Date.now());
    const sessions = next.sessions.map((s) =>
      s.machine === 'ssh:c1' ? { ...s, machine: 'ssh:c2', key: `ssh:c2/${s.sessionId}` } : s,
    );
    window.__setSnapshot({ ...next, sessions });
  });
  // The new read reaches the screen after a render: until then the menu is the old session's.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await canvas.focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Shift+F10');
    await expect(review).toBeDisabled({ timeout: 500 });
  }).toPass();
  await expect(review).toContainText('이 서버에 연결된 탭이 없습니다');
  expect(await page.evaluate(() => window.__reviewed.length)).toBe(1);
  expect(errors).toEqual([]);
});

test('takes a session out of the agent channel and resumes a stopped channel', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  const key = await page.evaluate(() => window.__sampleSnapshot(Date.now()).sessions[0].key);
  await page.evaluate((session) => {
    const at = Date.now();
    window.__setChannel({
      port: 51234,
      paused: ['서버 · app', '이 PC · web'],
      members: [
        {
          member: '0123456789ab',
          tab: '7d3c1f9e-0000-4000-8000-000000000001',
          name: '이 PC · web',
          program: 'claude',
          machine: 'local',
          ready: true,
          session,
          methods: ['initialize', 'tools/list'],
        },
      ],
      messages: [
        {
          id: 'channel-1',
          at,
          from: { session: null, agent: null, name: '서버 · app' },
          to: { session, agent: null, name: '이 PC · web' },
          summary: '빌드 끝났어요',
        },
      ],
    });
  }, key);
  // The monitor says the channel stopped, and its messages read like the others.
  await expect(
    page.getByText(/에이전트 채널이 멈췄습니다: 서버 · app와 이 PC · web/),
  ).toBeVisible();
  await expect(page.locator('.sr-only')).toContainText('서버 · app → 이 PC · web: 빌드 끝났어요');
  const menu = page.getByRole('menu', { name: '세션 메뉴' });
  await page.locator('canvas').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+F10');
  await menu.getByRole('menuitem', { name: '에이전트 채널에서 빼기' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+F10');
  await menu.getByRole('menuitem', { name: '에이전트 채널 다시 켜기' }).click();
  // Another session is not in the channel: only the resume is offered.
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '에이전트 채널에서 빼기' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '에이전트 채널 다시 켜기' })).toBeVisible();
  expect(await page.evaluate(() => window.__channelCalls)).toEqual([
    'leave 0123456789ab',
    'resume',
  ]);
  expect(errors).toEqual([]);
});

test('lets the window show through when its background is see-through', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.setItem('dachsterm.appearance.transparency', '40'));
  await open(page, 'pms-retro-light');
  await expect.poll(() => colors(page)).toBeGreaterThan(40);
  const pane = await page
    .locator('.agent-monitor')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  // 40% transparency leaves 60% of the terminal background: `#rrggbb99`.
  expect(pane).toMatch(/^rgba\(\d+, \d+, \d+, 0\.6\)$/);
  // The canvas paints no background: most of it stays empty for the pane's color to show.
  const empty = await page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let clear = 0;
    let all = 0;
    for (let i = 3; i < data.length; i += 4 * 53, all++) if (data[i] === 0) clear++;
    return clear / all;
  });
  expect(empty).toBeGreaterThan(0.5);
});
