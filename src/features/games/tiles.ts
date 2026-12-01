import type { Direction, Random } from './engines';

export type TileSlide = { from: number; to: number; value: number };
export type Tiles = {
  cells: number[];
  score: number;
  won: boolean;
  over: boolean;
  turn: number;
  merged: number[];
  slides: TileSlide[];
  spawned: number | null;
};
function addTile(cells: number[], random: Random): number | null {
  const free = cells.flatMap((n, i) => (n === 0 ? [i] : []));
  if (!free.length) return null;
  const position = free[Math.floor(random() * free.length)];
  cells[position] = random() < 0.9 ? 2 : 4;
  return position;
}
export function newTiles(random: Random = Math.random): Tiles {
  const cells = Array<number>(16).fill(0);
  addTile(cells, random);
  addTile(cells, random);
  return {
    cells,
    turn: 0,
    merged: [],
    slides: [],
    spawned: null,
    score: 0,
    won: false,
    over: false,
  };
}
export function tilesOver(cells: number[]): boolean {
  return cells.every(
    (n, i) => n !== 0 && (i % 4 === 3 || n !== cells[i + 1]) && (i >= 12 || n !== cells[i + 4]),
  );
}
export function moveTiles(state: Tiles, direction: Direction, random: Random = Math.random): Tiles {
  if (state.over) return state;
  const cells = [...state.cells];
  const merges: number[] = [];
  const slides: TileSlide[] = [];
  let score = state.score;
  for (let line = 0; line < 4; line++) {
    const indices = Array.from({ length: 4 }, (_, i) =>
      direction === 'left'
        ? line * 4 + i
        : direction === 'right'
          ? line * 4 + 3 - i
          : direction === 'up'
            ? i * 4 + line
            : (3 - i) * 4 + line,
    );
    const occupied = indices.filter((index) => state.cells[index] !== 0);
    const merged: number[] = [];
    for (let i = 0; i < occupied.length; i++) {
      const from = occupied[i];
      const to = indices[merged.length];
      const value = state.cells[from];
      const pair = occupied[i + 1];
      if (value === state.cells[pair]) {
        slides.push({ from, to, value }, { from: pair, to, value });
        merges.push(to);
        merged.push(value * 2);
        score += value * 2;
        i++;
      } else {
        if (from !== to) slides.push({ from, to, value });
        merged.push(value);
      }
    }
    indices.forEach((index, i) => {
      cells[index] = merged[i] ?? 0;
    });
  }
  if (cells.every((n, i) => n === state.cells[i])) return state;
  const spawned = addTile(cells, random);
  return {
    cells,
    spawned,
    slides,
    merged: merges,
    turn: state.turn + 1,
    score,
    won: state.won || cells.some((n) => n >= 2048),
    over: tilesOver(cells),
  };
}
