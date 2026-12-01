import { expect, it } from 'vitest';
import { computerPlacement, discResult, flips, newOthello, placeDisc, placements } from './othello';
it('opens with four legal placements and leaves illegal clicks unchanged', () => {
  const s = newOthello();
  const legal = placements(s.board, s.turn);
  expect(legal).toEqual([19, 26, 37, 44]);
  expect(legal).toContain(computerPlacement(s, legal));
  expect(placeDisc(s, 18)).toBe(s);
  const next = placeDisc(s, 19);
  expect(discResult(next)).toEqual({ black: 4, white: 1, result: null });
  expect(next.turn).toBe('second');
});
it('flips all eight closed lines and never wraps over a board edge', () => {
  const s = newOthello();
  s.board.fill(null);
  for (const dir of [-9, -8, -7, -1, 1, 7, 8, 9]) {
    s.board[27 + dir] = 'second';
    s.board[27 + 2 * dir] = 'first';
  }
  expect(flips(s.board, 27, 'first')).toHaveLength(8);
  s.board.fill(null);
  s.board[8] = 'second';
  s.board[9] = 'first';
  expect(flips(s.board, 7, 'first')).toEqual([]);
});
it('passes an unplayable turn and ends immediately when neither side can move', () => {
  const s = newOthello();
  s.board.fill('first');
  for (const i of [1, 5]) s.board[i] = 'second';
  for (const i of [2, 6]) s.board[i] = null;
  const again = placeDisc(s, 2);
  expect(again.skipped).toBe('second');
  expect(again.turn).toBe('first');
  const end = placeDisc(again, 6);
  expect(end.over).toBe(true);
  expect(discResult(end)).toEqual({ black: 64, white: 0, result: '흑 승리' });
  const early = newOthello();
  early.board.fill(null);
  early.board[0] = 'first';
  early.board[1] = 'second';
  expect(placeDisc(early, 2).over).toBe(true);
  expect(
    discResult({
      ...s,
      board: Array.from({ length: 64 }, (_, i) => (i % 2 ? 'first' : 'second')),
      over: true,
    }).result,
  ).toBe('무승부');
});

it('avoids handing the opponent a corner on hard', () => {
  const s = newOthello();
  s.board = [...'.B.B.....BBWW.....BBWWWW...WBW.B..WBBBB..W.B.BW...B.............'].map((p) =>
    p === '.' ? null : p === 'B' ? 'first' : 'second',
  );
  const moves = placements(s.board, s.turn);
  function givesCorner(level: 'normal' | 'hard') {
    const after = placeDisc(s, computerPlacement(s, moves, level)!);
    return placements(after.board, after.turn).some((sq) => [0, 7, 56, 63].includes(sq));
  }
  expect(givesCorner('normal')).toBe(true);
  expect(givesCorner('hard')).toBe(false);
});
