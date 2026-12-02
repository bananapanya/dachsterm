import { between, forward, owner, path, type Side } from './geometry';

export const chessRanks = [
  'rnbqkbnr',
  'pppppppp',
  '........',
  '........',
  '........',
  '........',
  'PPPPPPPP',
  'RNBQKBNR',
];
export const promotions = ['q', 'r', 'b', 'n'] as const;
export type Promotion = (typeof promotions)[number];

export function chessReach(
  board: string[],
  from: number,
  to: number,
  side: Side,
  ep: number | null,
  attack: boolean,
) {
  const { dx, dy, ax, ay, straight, diagonal } = path(from, to, 8);
  const piece = board[from].toLowerCase();
  switch (piece) {
    case 'p': {
      const step = forward(side);
      if (ax === 1 && dy === step) return attack || owner(board[to]) !== null || to === ep;
      if (attack || dx !== 0 || board[to] !== '.') return false;
      if (dy === step) return true;
      const home = side === 'first' ? 6 : 1;
      return Math.floor(from / 8) === home && dy === step * 2 && board[from + step * 8] === '.';
    }
    case 'n':
      return ax * ay === 2;
    case 'k':
      return Math.max(ax, ay) === 1;
    case 'r':
    case 'b':
    case 'q':
      if (!(straight && piece !== 'b') && !(diagonal && piece !== 'r')) return false;
      return between(board, from, to, 8).length === 0;
    default:
      return false;
  }
}

export const rookCorners = [
  [0, 'q'],
  [7, 'k'],
  [56, 'Q'],
  [63, 'K'],
] as const;

export function insufficientMaterial(board: string[]) {
  const pieces = board.flatMap((piece, square) =>
    piece === '.' || piece.toLowerCase() === 'k' ? [] : [{ piece: piece.toLowerCase(), square }],
  );
  if (pieces.length === 0) return true;
  if (pieces.length === 1 && pieces[0].piece === 'n') return true;
  const color = (sq: number) => ((sq % 8) + Math.floor(sq / 8)) % 2;
  return pieces.every(
    ({ piece, square }) => piece === 'b' && color(square) === color(pieces[0].square),
  );
}
