import { expect, test, type Locator } from '@playwright/test';
import { games } from '../../src/features/games/catalog';
import { arrangeTabs, openGame } from './helpers';

async function expectBoardFits(panel: Locator) {
  const board = panel.locator('.game-board, .strategy-board, .scent-board, .survivor-field');
  await expect(board).toBeVisible();
  await expect
    .poll(() =>
      board.evaluate((element) => {
        const pane = element.closest('.game-terminal')!;
        const p = pane.getBoundingClientRect();
        const b = element.getBoundingClientRect();
        const inside = (rect: DOMRect, bounds = p) =>
          rect.left >= bounds.left - 1 &&
          rect.right <= bounds.right + 1 &&
          rect.top >= bounds.top - 1 &&
          rect.bottom <= bounds.bottom + 1;
        const contents = element.querySelectorAll(
          ':scope > svg, :scope > canvas, :scope > button, .block-cell, .number-tile, .snake-cell',
        );
        return {
          paneOverflows:
            pane.scrollHeight > pane.clientHeight + 1 || pane.scrollWidth > pane.clientWidth + 1,
          boardFits: inside(b) && b.height >= 60 && b.width >= 60,
          contentsFit: Array.from(contents).every((cell) =>
            inside(cell.getBoundingClientRect(), b),
          ),
          footerFits: Array.from(
            pane.querySelectorAll('.game-footer button, .strategy-options button'),
          ).every((button) => inside(button.getBoundingClientRect())),
        };
      }),
    )
    .toEqual({ paneOverflows: false, boardFits: true, contentsFit: true, footerFits: true });
}

for (const { id, title } of games) {
  test(`${id} keeps its board and round actions inside a resized split`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 660 });
    await page.goto('/');
    for (const other of games.filter((g) => g.id !== id).slice(0, 3))
      await openGame(page, other.title);
    await openGame(page, title);
    const panel = page.locator(`#game-panel-${id}`);
    if (id === 'survivor') {
      await panel.getByRole('button', { name: '새 도전 시작' }).click();
      await panel.locator('canvas').press('p');
    }
    for (const layout of ['모든 탭 좌우', '모든 탭 상하', '모든 탭 2 × 2']) {
      await arrangeTabs(page, layout);
      await page.getByRole('tab', { name: title, exact: true }).click();
      await expectBoardFits(panel);
    }
    const tools = panel.getByRole('button', { name: '조작·안내' });
    await expect(tools).toHaveAttribute('aria-expanded', 'false');
    await tools.click();
    await expect(panel.locator('.game-tools')).toBeVisible();
    await expectBoardFits(panel);
    await tools.click();
    await expect(panel.locator('.game-tools')).toBeHidden();
    if (id === 'snack') {
      const start = panel.locator('.snack-board').getByRole('button', { name: '게임 시작' });
      await expect
        .poll(() =>
          start.evaluate((button) => {
            const r = button.getBoundingClientRect();
            return button.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            );
          }),
        )
        .toBe(true);
      await start.click();
      await expect(panel.getByRole('button', { name: '일시정지', exact: true })).toBeVisible();
    }
    await page.setViewportSize({ width: 880, height: 440 });
    await expectBoardFits(panel);
    await page.setViewportSize({ width: 1420, height: 900 });
    await expectBoardFits(panel);
  });
}
