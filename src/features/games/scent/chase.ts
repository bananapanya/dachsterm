import type { Direction } from '../engines';
import { distances, mazes, type Exit, type Maze } from './mazes';

export type Runner = { cell: number; to: number; direction: Direction; progress: number };
export type Cat = Runner & { wait: number };
type Phase = 'running' | 'caught' | 'clear' | 'lost' | 'won';
type Cue = 'crumb' | 'bone' | 'tag' | 'caught' | 'clear';
export type Chase = {
  stage: number;
  phase: Phase;
  dog: Runner;
  cats: Cat[];
  steer: Direction;
  remaining: ReadonlySet<number>;
  score: number;
  lives: number;
  elapsed: number;
  power: number;
  grace: number;
  combo: number;
  tags: number;
  cue: Cue | null;
  sequence: number;
  popup: { cell: number; points: number; until: number } | null;
};

export const opposite: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};
const rest = (cell: number, direction: Direction = 'right'): Runner => ({
  cell,
  to: cell,
  direction,
  progress: 0,
});
function lineup(maze: Maze) {
  return {
    dog: rest(maze.start),
    cats: maze.dens.map((cell, i) => ({
      ...rest(cell, 'up'),
      wait: 1.4 + 1.15 * i,
    })),
    steer: 'right' as Direction,
    elapsed: 0,
    grace: 1.5,
    power: 0,
    combo: 0,
    popup: null,
  };
}
export function newChase(stage = 0): Chase {
  const maze = mazes[stage];
  return {
    stage,
    phase: 'running',
    ...lineup(maze),
    remaining: maze.treats,
    score: 0,
    lives: 3,
    tags: 0,
    cue: null,
    sequence: 0,
  };
}
export function continueChase(state: Chase): Chase {
  if (state.phase === 'caught')
    return { ...state, ...lineup(mazes[state.stage]), phase: 'running' };
  if (state.phase === 'clear')
    return {
      ...newChase(state.stage + 1),
      score: state.score,
      lives: Math.min(3, state.lives + 1),
      tags: state.tags,
      sequence: state.sequence,
    };
  return state;
}
export function steerChase(state: Chase, direction: Direction): Chase {
  if (state.phase !== 'running') return state;
  const dog = state.dog;
  // Reverse in the middle of a lane without snapping back to its entrance.
  if (dog.to !== dog.cell && direction === opposite[dog.direction])
    return {
      ...state,
      steer: direction,
      dog: { cell: dog.to, to: dog.cell, direction, progress: 1 - dog.progress },
    };
  return { ...state, steer: direction };
}
function advance(
  runner: Runner,
  distance: number,
  choose: (runner: Runner) => Exit | undefined,
): Runner {
  let { cell, to, direction, progress } = runner;
  while (distance > 0) {
    if (cell === to) {
      const exit = choose({ cell, to, direction, progress });
      if (!exit) break;
      to = exit.to;
      direction = exit.direction;
    }
    const step = Math.min(1 - progress, distance);
    distance -= step;
    progress += step;
    if (progress >= 1) {
      cell = to;
      progress = 0;
    }
  }
  return { cell, to, direction, progress };
}

export function position(runner: Runner, width: number) {
  const x = runner.cell % width;
  const y = Math.floor(runner.cell / width);
  if (runner.to === runner.cell) return { x, y };
  const deltaX = runner.direction === 'right' ? 1 : runner.direction === 'left' ? -1 : 0;
  return {
    x: x + deltaX * runner.progress,
    y: y + (Math.floor(runner.to / width) - y) * runner.progress,
  };
}
function touching(a: Runner, b: Runner, width: number) {
  const dog = position(a, width),
    cat = position(b, width);
  const dx = Math.abs(dog.x - cat.x);
  return Math.hypot(Math.min(dx, width - dx), dog.y - cat.y) < 0.64;
}

function catExit(state: Chase, maze: Maze, cat: Runner, index: number) {
  const choices = maze.exits[cat.cell].filter((exit) => exit.direction !== opposite[cat.direction]);
  if (choices.length < 2) return choices[0] ?? maze.exits[cat.cell][0];
  let target = state.dog.to;
  const evading = state.power > 0;
  if (!evading) {
    // The tabby follows Dachs, the tuxedo cuts ahead, the calico guards its corner up close.
    const patrol = state.elapsed % 18 < 3.5;
    if (patrol || (index === 2 && distances(maze, target)[cat.cell] < 6))
      target = maze.corners[(index + Math.floor(state.elapsed / 18)) % maze.corners.length];
    else if (index === 1) {
      for (let step = 0; step < 4; step++) {
        const next = maze.exits[target].find((exit) => exit.direction === state.dog.direction);
        if (!next) break;
        target = next.to;
      }
    }
  }
  const costs = distances(maze, target);
  return choices.reduce((best, exit) =>
    (evading ? costs[exit.to] > costs[best.to] : costs[exit.to] < costs[best.to]) ? exit : best,
  );
}

function signal(state: Chase, cue: Cue) {
  state.cue = cue;
  state.sequence++;
}
function collect(state: Chase, maze: Maze) {
  const cell = state.dog.cell;
  if (!state.remaining.has(cell)) return;
  const rest = new Set(state.remaining);
  rest.delete(cell);
  state.remaining = rest;
  const bone = maze.bones.has(cell);
  state.score += bone ? 50 : 10;
  if (bone) {
    state.power = 7 - state.stage * 0.55;
    state.combo = 0;
  }
  signal(state, bone ? 'bone' : 'crumb');
  if (!rest.size) {
    state.score += 300;
    state.phase = state.stage === mazes.length - 1 ? 'won' : 'clear';
    signal(state, 'clear');
  }
}

function tick(previous: Chase, dt: number): Chase {
  const maze = mazes[previous.stage];
  const state = {
    ...previous,
    elapsed: previous.elapsed + dt,
    power: Math.max(0, previous.power - dt),
    grace: Math.max(0, previous.grace - dt),
  };
  state.dog = advance(state.dog, dt * 5.6, (dog) => {
    const exits = maze.exits[dog.cell];
    return (
      exits.find((exit) => exit.direction === state.steer) ??
      exits.find((exit) => exit.direction === dog.direction)
    );
  });
  if (state.dog.cell !== previous.dog.cell) collect(state, maze);
  if (state.phase !== 'running') return state;
  state.cats = previous.cats.map((cat, index) => {
    if (cat.wait > 0) return { ...cat, wait: Math.max(0, cat.wait - dt) };
    const speed = state.power ? 2.65 : 3.65 + state.stage * 0.28 + index * 0.08;
    return { ...advance(cat, speed * dt, (at) => catExit(state, maze, at, index)), wait: 0 };
  });
  for (const [i, cat] of state.cats.entries()) {
    if (cat.wait > 0 || !touching(state.dog, cat, maze.width)) continue;
    if (state.power > 0) {
      const points = 200 * 2 ** state.combo;
      state.combo++;
      state.tags++;
      state.score += points;
      state.popup = { cell: state.dog.cell, points, until: state.elapsed + 0.9 };
      state.cats[i] = { ...rest(maze.dens[i]), wait: state.power + 1.5 };
      signal(state, 'tag');
    } else if (state.grace <= 0) {
      state.lives--;
      state.phase = state.lives ? 'caught' : 'lost';
      signal(state, 'caught');
      break;
    }
  }
  return state;
}

export function stepChase(state: Chase, seconds: number) {
  // Small steps catch head-on crossings. Discard a background/stalled frame's backlog.
  let left = Math.min(seconds, 0.1);
  while (left > 0 && state.phase === 'running') {
    const dt = Math.min(left, 1 / 60);
    state = tick(state, dt);
    left -= dt;
  }
  return state;
}
