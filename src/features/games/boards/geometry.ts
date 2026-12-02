export type Side = 'first' | 'second';
export const other = (side: Side): Side => (side === 'first' ? 'second' : 'first');
export const forward = (side: Side) => (side === 'first' ? -1 : 1);
export const owner = (piece: string): Side | null =>
  piece === '.' ? null : piece === piece.toUpperCase() ? 'first' : 'second';
export const forSide = (piece: string, side: Side) =>
  side === 'first' ? piece.toUpperCase() : piece.toLowerCase();

export interface Path {
  dx: number;
  dy: number;
  ax: number;
  ay: number;
  straight: boolean;
  diagonal: boolean;
}

export function path(from: number, to: number, width: number): Path {
  const dx = (to % width) - (from % width);
  const dy = Math.floor(to / width) - Math.floor(from / width);
  return {
    dx,
    dy,
    ax: Math.abs(dx),
    ay: Math.abs(dy),
    straight: dx === 0 || dy === 0,
    diagonal: Math.abs(dx) === Math.abs(dy),
  };
}

// Only called for distinct squares on one rank, file or diagonal.
export function between(board: string[], from: number, to: number, width: number): string[] {
  const { dx, dy } = path(from, to, width);
  const stride = Math.sign(dx) + Math.sign(dy) * width;
  const pieces: string[] = [];
  for (let i = from + stride; i !== to; i += stride) {
    if (board[i] !== '.') pieces.push(board[i]);
  }
  return pieces;
}
