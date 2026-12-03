import type { Maze } from './mazes';

export const TILE = 24;
type Vertex = [number, number];
type Edge = { end: Vertex; heading: number };

// Trace exposed wall edges, then round each bend once across the whole island.
// A right turn at a diagonal contact keeps the two touching outlines independent.
export function wallPath(maze: Maze) {
  const edges = new Map<string, Edge[]>();
  const wall = (x: number, y: number) =>
    x >= 0 && x < maze.width && y >= 0 && y < maze.height && !maze.exits[y * maze.width + x].length;
  function add(x: number, y: number, end: Vertex, heading: number) {
    const key = [x, y].join(',');
    const list = edges.get(key) ?? [];
    list.push({ end, heading });
    edges.set(key, list);
  }
  for (let y = 0; y < maze.height; y++)
    for (let x = 0; x < maze.width; x++) {
      if (!wall(x, y)) continue;
      if (!wall(x, y - 1)) add(x, y, [x + 1, y], 0);
      if (!wall(x + 1, y)) add(x + 1, y, [x + 1, y + 1], 1);
      if (!wall(x, y + 1)) add(x + 1, y + 1, [x, y + 1], 2);
      if (!wall(x - 1, y)) add(x, y + 1, [x, y], 3);
    }
  const paths: string[] = [];
  while (edges.size) {
    const start = edges.keys().next().value!;
    let key = start,
      heading = 0;
    const points: Vertex[] = [];
    do {
      const exits = edges.get(key)!;
      const right = exits.findIndex((edge) => edge.heading === (heading + 1) % 4);
      const [edge] = exits.splice(Math.max(0, right), 1);
      if (!exits.length) edges.delete(key);
      heading = edge.heading;
      points.push(edge.end);
      key = edge.end.join(',');
    } while (key !== start);
    const corners = points.filter(([x, y], i) => {
      const [px, py] = points[(i + points.length - 1) % points.length];
      const [nx, ny] = points[(i + 1) % points.length];
      return px !== nx && py !== ny && (px !== x || py !== y);
    });
    paths.push(
      corners
        .map(([x, y], i) => {
          const prev = corners[(i + corners.length - 1) % corners.length];
          const next = corners[(i + 1) % corners.length];
          const at = ([a, b]: Vertex) =>
            [x * TILE + Math.sign(a - x) * 5, y * TILE + Math.sign(b - y) * 5].join(' ');
          return `${i ? 'L' : 'M'}${at(prev)}Q${x * TILE} ${y * TILE} ${at(next)}`;
        })
        .join('') + 'Z',
    );
  }
  return paths.join('');
}
