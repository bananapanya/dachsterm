import { expect, test } from '@playwright/test';
import { openGame } from './helpers';

for (const width of [360, 1280]) {
  test('board moves, keyboard, tab retention and restart at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.goto('/');
    await openGame(page, '체스');
    const chess = page.getByRole('tabpanel', { name: '체스', exact: true });
    await chess.getByLabel('대국 상대').selectOption('local');
    const pawn = chess.getByRole('button', { name: 'e2 백 폰', exact: true });
    await pawn.press('Enter');
    await pawn.press('ArrowUp');
    await expect(chess.getByRole('button', { name: 'e3 빈칸 착수 가능' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(chess.getByRole('button', { name: 'e4 백 폰' })).toBeVisible();
    await expect(chess.getByRole('status')).toHaveText('흑 차례');

    await openGame(page, '장기');
    const janggi = page.getByRole('tabpanel', { name: '장기', exact: true });
    await janggi.getByLabel('대국 상대').selectOption('local');
    await janggi.getByLabel('초 차림').selectOption('상마마상');
    await expect(janggi.getByRole('button', { name: '10행 2열 초 상' })).toBeVisible();
    await janggi.getByRole('button', { name: '7행 1열 초 졸' }).click();
    await janggi.getByRole('button', { name: '6행 1열 빈칸 착수 가능' }).click();
    await expect(janggi.getByRole('status')).toHaveText('한 차례');
    await janggi.getByRole('button', { name: '한 수 쉼' }).click();
    await janggi.getByRole('button', { name: '한 수 쉼' }).click();
    await expect(janggi.getByRole('status')).toContainText('무승부');

    await openGame(page, '오델로');
    const othello = page.getByRole('tabpanel', { name: '오델로', exact: true });
    await othello.getByLabel('대국 상대').selectOption('local');
    await othello.getByRole('button', { name: 'd3 빈칸 착수 가능' }).click();
    await expect(othello.getByRole('status')).toContainText('흑 4 · 백 1');
    await expect(othello.getByRole('button', { name: 'd4 흑돌' })).toBeVisible();
    for (const [name, panel] of [
      ['오델로', othello],
      ['장기', janggi],
      ['체스', chess],
    ] as const) {
      await page.getByRole('tab', { name, exact: true }).click();
      expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      if (name !== '체스') {
        const diameter = await panel
          .locator('.strategy-piece')
          .first()
          .evaluate((piece) => {
            const cell = piece.parentElement!.getBoundingClientRect();
            return piece.getBoundingClientRect().width / cell.width;
          });
        expect(diameter).toBeGreaterThan(0.6);
      }
    }
    await expect(chess.getByRole('button', { name: 'e4 백 폰' })).toBeVisible();
    await chess.getByRole('button', { name: '다시 시작' }).click();
    await expect(pawn).toBeVisible();
  });
}
for (const [game, from, to, turn] of [
  ['체스', 'e2 백 폰', 'e4 빈칸 착수 가능', '백 차례'],
  ['장기', '7행 1열 초 졸', '6행 1열 빈칸 착수 가능', '초 차례'],
  ['오델로', '', 'd3 빈칸 착수 가능', '흑 차례'],
]) {
  test(game + ' offline computer replies', async ({ page }) => {
    await page.goto('/');
    await openGame(page, game);
    const panel = page.getByRole('tabpanel', { name: game, exact: true });
    const level = panel.getByRole('combobox', { name: '난이도' });
    await expect(level).toHaveValue('normal');
    await level.selectOption('hard');
    if (from) await panel.getByRole('button', { name: from, exact: true }).click();
    await panel.getByRole('button', { name: to, exact: true }).click();
    await expect(panel.getByRole('status')).toContainText(turn);
    if (game === '오델로') await expect(panel.getByRole('status')).toContainText('흑 3 · 백 3');
    else
      await expect(panel.locator('button[data-last] .strategy-piece')).toHaveAttribute(
        'data-side',
        'second',
      );
    const board = panel.getByRole('group', { name: game + ' 게임판' });
    const position = await board.innerHTML();
    await level.selectOption('easy');
    await expect(level).toHaveValue('easy');
    expect(await board.innerHTML()).toBe(position);
    await panel.getByLabel('대국 상대').selectOption('local');
    await expect(level).toHaveCount(0);
    await panel.getByLabel('대국 상대').selectOption('computer');
    await expect(level).toHaveValue('easy');
  });
}
