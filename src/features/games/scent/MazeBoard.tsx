import { memo, useId } from 'react';
import { DachsSprite } from '../DachsSprite';
import { Landmarks } from './Landmarks';
import { mazes, type Maze } from './mazes';
import { position, type Chase, type Runner } from './chase';
import { TILE, wallPath } from './walls';

export function Bone() {
  return (
    <path
      d="M-5 -3.6C-8 -6.9 -11 -3.9 -9.3 -1.3C-11.7 1.6 -8.6 5 -5.5 3H5.5C8.6 5 11.7 1.6 9.3 -1.3C11 -3.9 8 -6.9 5 -3.6Z"
      transform="rotate(-26)"
    />
  );
}
const patterns = {
  bakery: 'M3 7h7m5 7h6',
  glasshouse: 'M5 13q0 -6 7 -7q0 6 -7 7m0 0l3 -3',
  market: 'M4 6l3 4 3 -4m4 8l3 4 3 -4',
  harbor: 'M2 10q3 -3 6 0t6 0t6 0',
  beacon: 'M7 4v6m-3 -3h6m5 9h3',
};
const Terrain = memo(function Terrain({ maze }: { maze: Maze }) {
  const id = useId();
  const path = wallPath(maze);
  return (
    <g>
      <defs>
        <pattern id={id} width="24" height="22" patternUnits="userSpaceOnUse">
          <path d={patterns[maze.district]} className="scent-etch" />
        </pattern>
      </defs>
      <path d={path} fillRule="evenodd" className="scent-wall" />
      <path d={path} fillRule="evenodd" fill={`url(#${id})`} />
      <Landmarks district={maze.district} />
      {maze.exits.map(
        (exits, cell) =>
          cell % maze.width === 0 &&
          exits.length > 0 && (
            <g
              key={cell}
              transform={`translate(0 ${(Math.floor(cell / maze.width) + 0.5) * TILE})`}
              className="scent-portal"
            >
              <path d="m6 -5 -4 5 4 5" />
              <path d={`m${maze.width * TILE - 6} -5 4 5 -4 5`} />
            </g>
          ),
      )}
    </g>
  );
});
const Trail = memo(function Trail({
  maze,
  remaining,
}: {
  maze: Maze;
  remaining: ReadonlySet<number>;
}) {
  const crumbs: string[] = [];
  const bones = [];
  for (const cell of remaining) {
    const x = ((cell % maze.width) + 0.5) * TILE,
      y = (Math.floor(cell / maze.width) + 0.5) * TILE;
    if (maze.bones.has(cell))
      bones.push(
        <g key={cell} className="scent-bone" transform={`translate(${x} ${y})`}>
          <circle r="10" className="scent-bone-ring" />
          <Bone />
        </g>,
      );
    else crumbs.push(`M${x - 2.2} ${y}a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0`);
  }
  return (
    <g>
      <path d={crumbs.join('')} className="scent-crumbs" />
      {bones}
    </g>
  );
});

function CatFace({
  index,
  scared,
  sleeping,
}: {
  index: number;
  scared: boolean;
  sleeping: boolean;
}) {
  return (
    <g
      className={`scent-cat cat-${index} ${scared ? 'evading' : ''}`}
      opacity={sleeping ? 0.62 : 1}
    >
      <path
        className="cat-head"
        d="M-9 -2 -9 -11Q-9 -12 -7 -11L-2 -7Q1 -8 4 -7L9 -11Q10 -12 10 -10L10 -1C14 12 -15 12 -9 -2Z"
      />
      <path
        className="cat-mark"
        d={
          index === 0
            ? 'M-4 -7l2 4 1 -4m2 0 1 4 2 -4'
            : index === 1
              ? 'M-7 4Q-2 3 1 -3Q2 2 7 4Q2 10 -7 4'
              : 'M-8 -8Q-3 -8 -3 -4T-8 0Z'
        }
      />
      {sleeping ? (
        <path className="cat-lines" d="m-6 0 3 1 2 -1m4 0 2 1 2 -1" />
      ) : (
        <g className="cat-eyes">
          <ellipse cx="-4" cy="0" rx={scared ? 2 : 1.5} ry="2" />
          <ellipse cx="4.5" cy="0" rx={scared ? 2 : 1.5} ry="2" />
        </g>
      )}
      <path
        className="cat-lines"
        d={scared ? 'M-3 5l2 -2 2 2 2 -2' : 'm-1 3 1 1 1 -1m-8 -1 -4 -1m18 1 4 -1'}
      />
    </g>
  );
}
function Actor({
  runner,
  width,
  children,
}: {
  runner: Runner;
  width: number;
  children: React.ReactNode;
}) {
  const { x, y } = position(runner, width);
  const tx = (x + 0.5) * TILE,
    ty = (y + 0.5) * TILE;
  const wrap = x < 0.2 ? width * TILE : x > width - 1.2 ? -width * TILE : 0;
  return (
    <g>
      <g transform={`translate(${tx} ${ty})`}>{children}</g>
      {wrap !== 0 && <g transform={`translate(${tx + wrap} ${ty})`}>{children}</g>}
    </g>
  );
}
export function MazeBoard({ state, moving }: { state: Chase; moving: boolean }) {
  const maze = mazes[state.stage];
  const dog = state.dog;
  const frame =
    state.phase === 'caught' || state.phase === 'lost'
      ? 5
      : moving && dog.cell !== dog.to
        ? 1 + (Math.floor(state.elapsed * 8) % 2)
        : 0;
  const popup = state.popup;
  return (
    <svg
      className="scent-maze-art"
      viewBox={`0 0 ${maze.width * TILE} ${maze.height * TILE}`}
      aria-hidden="true"
    >
      <Terrain maze={maze} />
      <Trail maze={maze} remaining={state.remaining} />
      <svg width={maze.width * TILE} height={maze.height * TILE} overflow="hidden">
        {state.cats.map((cat, i) => (
          <Actor key={i} runner={cat} width={maze.width}>
            <CatFace index={i} sleeping={cat.wait > 0} scared={state.power > 0 && cat.wait <= 0} />
          </Actor>
        ))}
        <Actor runner={dog} width={maze.width}>
          {(state.power > 0 || (state.grace > 0 && moving)) && (
            <ellipse rx="14" ry="10" className={state.power ? 'scent-aura' : 'scent-grace'} />
          )}
          <g transform={`translate(0 6) scale(${dog.direction === 'left' ? -0.32 : 0.32} 0.32)`}>
            <DachsSprite frame={frame} />
          </g>
          <path
            d="m-2 0 3 -2 -3 -2"
            className="scent-heading"
            transform={`rotate(${{ right: 0, down: 90, left: 180, up: 270 }[dog.direction]}) translate(15 2)`}
          />
        </Actor>
      </svg>
      {popup && popup.until > state.elapsed && (
        <text
          className="scent-points"
          x={((popup.cell % maze.width) + 0.5) * TILE}
          y={(Math.floor(popup.cell / maze.width) + 0.2) * TILE}
          textAnchor="middle"
        >
          +{popup.points}
        </text>
      )}
    </svg>
  );
}
