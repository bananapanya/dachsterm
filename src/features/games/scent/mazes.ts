import type { Direction } from '../engines';

const layouts = [
  {
    district: 'bakery',
    rows: [
      '##################',
      '#O...............#',
      '#.#####.##.#####.#',
      '#.#####.##.#####.#',
      '#.......##C.....C#',
      '#.##.##.##.##.##.#',
      '#.##.##.##.##.##.#',
      '#....##....##....#',
      '#.##.########.##.#',
      '#.##.########.##.#',
      '#...D...........O#',
      '##################',
    ],
  },
  {
    district: 'glasshouse',
    rows: [
      '####################',
      '#O......#.........O#',
      '#.#####.#.##.#####.#',
      '#.#####.#.##.#####.#',
      '#....##..C...##....#',
      '#.##.####.#####.##.#',
      '....................',
      '#.##.####.#####.##.#',
      '#.##.####.#####.##.#',
      '#....##......##C...#',
      '#.#####.#.##.#####.#',
      '#.#####.#.##.#####.#',
      '#...D....O##.......#',
      '####################',
    ],
  },
  {
    district: 'market',
    rows: [
      '####################',
      '#O................O#',
      '#.####.#####.#####.#',
      '#....#...C##.......#',
      '#.##.####.##.##.##.#',
      '#.##.####.##.##.##.#',
      '#...C..##......C##.#',
      '#.##.#.#####.##.##.#',
      '#.##.#.#####.##.##.#',
      '..##.........##.....',
      '#.####.##.##.#####.#',
      '#.####.##.##.#####.#',
      '#.....D...........O#',
      '####################',
    ],
  },
  {
    district: 'harbor',
    rows: [
      '#######################',
      '#O....................#',
      '#.#####.####.##.#####.#',
      '#.#####.####.##.#####.#',
      '.....##......##C.....C.',
      '#.##.##.##.####.##.##.#',
      '#.##.##.##.####.##.##.#',
      '#......C##O.....##....#',
      '#.##.##.####.##.##.##.#',
      '.....##....#.......##..',
      '#.#####.##.#.#####.##.#',
      '#.#####.##.#.#####.##.#',
      '#...D................O#',
      '#######################',
    ],
  },
  {
    district: 'beacon',
    rows: [
      '########################',
      '#O.........##.........O#',
      '#.#####.##.##.##.#####.#',
      '#.#####.##.##.##.#####.#',
      '#....##......C...##....#',
      '#.##.##.#####.##.##.##.#',
      '#.##.##.#####.##.##.##.#',
      '#...C...##....##.......#',
      '#.##.##.##.##.##.##.##.#',
      '#.##.##.##.##.##.##.##.#',
      '..##...............C##..',
      '#.##.#####.##.#####.##.#',
      '#.##.#####.##.#####.##.#',
      '#.......##....##.......#',
      '#.#####.##.##.##.#####.#',
      '#.#####.##.##.##.#####.#',
      '#O.....D..............O#',
      '########################',
    ],
  },
] as const;

export type District = (typeof layouts)[number]['district'];
export type Exit = { direction: Direction; to: number };
export type Maze = {
  district: District;
  width: number;
  height: number;
  exits: Exit[][];
  treats: ReadonlySet<number>;
  bones: ReadonlySet<number>;
  start: number;
  dens: number[];
  corners: number[];
};

const steps = [
  ['up', 0, -1],
  ['right', 1, 0],
  ['down', 0, 1],
  ['left', -1, 0],
] as const;

export const mazes: Maze[] = layouts.map(({ district, rows }) => {
  const width = rows[0].length;
  const height = rows.length;
  const tiles = rows.join('');
  const treats = new Set<number>();
  const bones = new Set<number>();
  const dens: number[] = [];
  const exits = Array.from(tiles, (tile, cell) => {
    if (tile === '#') return [];
    if (tile === 'O') bones.add(cell);
    if (tile === '.' || tile === 'O') treats.add(cell);
    if (tile === 'C') dens.push(cell);
    const result: Exit[] = [];
    for (const [direction, dx, dy] of steps) {
      const x = ((cell % width) + dx + width) % width;
      const y = Math.floor(cell / width) + dy;
      const to = y * width + x;
      if (y >= 0 && y < height && tiles[to] !== '#') result.push({ direction, to });
    }
    return result;
  });
  return {
    district,
    width,
    height,
    exits,
    treats,
    bones,
    start: tiles.indexOf('D'),
    dens,
    corners: [width + 1, 2 * width - 2, (height - 1) * width - 2, (height - 2) * width + 1],
  };
});

// Each static maze has a finite set of destinations. Cats share distance fields as they
// revisit the dog, patrol corners and tunnel mouths.
const routes = new WeakMap<Maze, Map<number, Int16Array>>();
export function distances(maze: Maze, target: number) {
  let fields = routes.get(maze);
  if (!fields) {
    fields = new Map();
    routes.set(maze, fields);
  }
  const existing = fields.get(target);
  if (existing) return existing;
  const costs = new Int16Array(maze.exits.length).fill(-1);
  costs[target] = 0;
  const queue = [target];
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i];
    for (const { to } of maze.exits[from]) {
      if (costs[to] >= 0) continue;
      costs[to] = costs[from] + 1;
      queue.push(to);
    }
  }
  fields.set(target, costs);
  return costs;
}
