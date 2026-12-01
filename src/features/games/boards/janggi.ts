import { between, forward, path, type Side } from './geometry';

export const formations = ['마상상마', '상마마상', '마상마상', '상마상마'] as const;
export type Formation = (typeof formations)[number];

export function janggiRanks(cho: Formation, han: Formation) {
  function back(rank: Formation) {
    const pieces = [...rank].map((piece) => (piece === '마' ? 'n' : 'b'));
    return ['r', pieces[0], pieces[1], 'a', '.', 'a', pieces[2], pieces[3], 'r'].join('');
  }
  return [
    back(han),
    '....k....',
    '.c.....c.',
    'p.p.p.p.p',
    '.........',
    '.........',
    'P.P.P.P.P',
    '.C.....C.',
    '....K....',
    back(cho).toUpperCase(),
  ];
}

function palace(index: number) {
  const x = index % 9,
    y = Math.floor(index / 9);
  if (x < 3 || x > 5) return null;
  if (y <= 2) return 'second';
  return y >= 7 ? 'first' : null;
}

function palaceDiagonal(from: number, to: number) {
  const zone = palace(from);
  if (!zone || zone !== palace(to)) return false;
  const center = zone === 'first' ? 76 : 13;
  const { ax, ay } = path(from, to, 9);
  return ax === ay && (from === center || to === center || from + to === 2 * center);
}

export function janggiReach(board: string[], from: number, to: number, side: Side) {
  const { dx, dy, ax, ay, straight } = path(from, to, 9);
  const alongPalace = palaceDiagonal(from, to);
  const sx = Math.sign(dx),
    sy = Math.sign(dy) * 9;
  switch (board[from].toLowerCase()) {
    case 'k':
    case 'a':
      return palace(to) === side && (ax + ay === 1 || (alongPalace && ax === 1));
    case 'p':
      return (
        (ay === 0 && ax === 1) || (dy === forward(side) && (ax === 0 || (alongPalace && ax === 1)))
      );
    case 'n':
      return ax * ay === 2 && board[from + (ax > ay ? sx : sy)] === '.';
    case 'b': {
      if (ax * ay !== 6 || ax + ay !== 5) return false;
      const first = from + (ax > ay ? sx : sy);
      return board[first] === '.' && board[first + sx + sy] === '.';
    }
    case 'r':
    case 'c': {
      if (!straight && !alongPalace) return false;
      const screens = between(board, from, to, 9);
      if (board[from].toLowerCase() === 'r') return screens.length === 0;
      return (
        screens.length === 1 && screens[0].toLowerCase() !== 'c' && board[to].toLowerCase() !== 'c'
      );
    }
    default:
      return false;
  }
}

export function facingGenerals(board: string[]) {
  const cho = board.indexOf('K'),
    han = board.indexOf('k');
  return cho % 9 === han % 9 && between(board, cho, han, 9).length === 0;
}
