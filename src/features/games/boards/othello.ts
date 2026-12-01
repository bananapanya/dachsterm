import { tr } from '../../../lib/i18n';
import { pickMove, type Difficulty } from './difficulty';
import { other, type Side } from './geometry';

export interface Othello {
  board: (Side | null)[];
  turn: Side;
  skipped: Side | null;
  over: boolean;
}
export function newOthello(): Othello {
  const board = Array<Side | null>(64).fill(null);
  board[27] = board[36] = 'second';
  board[28] = board[35] = 'first';
  return { board, turn: 'first', skipped: null, over: false };
}
export function flips(board: Othello['board'], square: number, side: Side) {
  const result: number[] = [];
  if (board[square] !== null) return result;
  for (const dx of [-1, 0, 1])
    for (const dy of [-1, 0, 1]) {
      if (!dx && !dy) continue;
      const line: number[] = [];
      let x = (square % 8) + dx,
        y = Math.floor(square / 8) + dy;
      while (x >= 0 && x < 8 && y >= 0 && y < 8) {
        const i = y * 8 + x;
        if (board[i] !== other(side)) {
          if (board[i] === side) result.push(...line);
          break;
        }
        line.push(i);
        x += dx;
        y += dy;
      }
    }
  return result;
}
export function placements(board: Othello['board'], side: Side) {
  return board.flatMap((_, sq) => (flips(board, sq, side).length ? [sq] : []));
}
export function placeDisc(s: Othello, sq: number): Othello {
  const captured = flips(s.board, sq, s.turn);
  if (s.over || !captured.length) return s;
  const board = s.board.slice();
  for (const i of [sq, ...captured]) board[i] = s.turn;
  const next = other(s.turn);
  if (placements(board, next).length) return { board, turn: next, skipped: null, over: false };
  const over = placements(board, s.turn).length === 0;
  return { board, turn: s.turn, skipped: over ? null : next, over };
}
export function discResult(s: Othello) {
  const black = s.board.filter((p) => p === 'first').length;
  const white = s.board.filter((p) => p === 'second').length;
  const result =
    black === white
      ? tr('games.board.draw')
      : black > white
        ? tr('games.board.blackWins')
        : tr('games.board.whiteWins');
  return { black, white, result: s.over ? result : null };
}
const corners = [0, 7, 56, 63];

function discScore(s: Othello, side: Side) {
  const { black, white } = discResult(s);
  const material = (black - white) * (side === 'first' ? 1 : -1);
  if (s.over) return 1000 * Math.sign(material) + material;
  const opponent = other(side);
  const balance = corners.reduce(
    (sum, sq) => sum + Number(s.board[sq] === side) - Number(s.board[sq] === opponent),
    0,
  );
  return 64 * balance + material - 2 * placements(s.board, opponent).length;
}

export function computerPlacement(
  s: Othello,
  squares: number[],
  difficulty: Difficulty = 'normal',
) {
  return pickMove(squares, difficulty, (sq) => {
    const next = placeDisc(s, sq);
    if (difficulty !== 'hard' || next.over) return discScore(next, s.turn);
    const replies = placements(next.board, next.turn);
    const scores = replies.map((reply) => discScore(placeDisc(next, reply), s.turn));
    // A forced pass gives the same player a second placement.
    return next.turn === s.turn ? Math.max(...scores) : Math.min(...scores);
  });
}
