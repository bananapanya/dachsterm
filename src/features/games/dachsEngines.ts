export const DACHS_HEIGHT = 360;
export const SNACK_SECONDS = 45;
export const SNACK_STREAK_SIZE = 3;
export const SNACK_STREAK_BONUS = 20;
export const SNACK_FLOOR = DACHS_HEIGHT - 35;
const clamp = (x: number, width: number) => Math.max(44, Math.min(width - 44, x));
export type SnackInput = { direction: number; target: number | null };
export type Treat = {
  id: number;
  x: number;
  y: number;
  speed: number;
  kind: 'bone' | 'star' | 'onion';
};
export type Snack = {
  x: number;
  velocity: number;
  facing: number;
  stride: number;
  reaction: number;
  reactionKind: 'bone' | 'star' | 'hurt';
  caught: number;
  stars: number;
  combo: number;
  bestCombo: number;
  bonusPoints: number;
  effects: { id: number; x: number; kind: Treat['kind']; life: number; points: number }[];
  elapsed: number;
  score: number;
  lives: number;
  shield: number;
  spawn: number;
  sequence: number;
  items: Treat[];
  over: boolean;
};
export function newSnack(width = 600): Snack {
  return {
    x: width / 2,
    velocity: 0,
    facing: 1,
    stride: 0,
    reaction: 0,
    reactionKind: 'bone',
    caught: 0,
    stars: 0,
    combo: 0,
    bestCombo: 0,
    bonusPoints: 0,
    effects: [],
    elapsed: 0,
    score: 0,
    lives: 3,
    shield: 0,
    spawn: 0.3,
    sequence: 0,
    items: [],
    over: false,
  };
}
export function stepSnack(
  previous: Snack,
  seconds: number,
  width: number,
  input: SnackInput,
  random = Math.random,
): Snack {
  if (previous.over) return previous;
  // Small physics steps keep acceleration and catches stable at 30/60/120 Hz.
  let remaining = Math.max(0, Math.min(seconds, 0.1, SNACK_SECONDS - previous.elapsed));
  if (remaining <= 1e-9) return previous;
  // Each rendered frame owns one snapshot. All physics substeps advance that same copy.
  const state = {
    ...previous,
    items: previous.items.map((item) => ({ ...item })),
    effects: previous.effects.map((effect) => ({ ...effect })),
  };
  while (remaining > 1e-9 && !state.over) {
    const dt = Math.min(remaining, 1 / 120);
    advanceSnack(state, dt, width, input, random);
    remaining -= dt;
  }
  return state;
}

export function snackMotion(s: Snack) {
  if (s.reaction > 0)
    return s.reactionKind === 'hurt' ? 'hurt' : s.reactionKind === 'star' ? 'jump' : 'eat';
  return Math.abs(s.velocity) > 20 ? 'run' : 'idle';
}

export function resizeSnack(s: Snack, from: number, to: number): Snack {
  const ratio = to / from;
  return {
    ...s,
    x: clamp(s.x * ratio, to),
    velocity: 0,
    items: s.items.map((item) => ({ ...item, x: item.x * ratio })),
    effects: s.effects.map((effect) => ({ ...effect, x: effect.x * ratio })),
  };
}

function advanceSnack(
  s: Snack,
  dt: number,
  width: number,
  input: SnackInput,
  random: () => number,
): void {
  s.elapsed += dt;
  s.shield = Math.max(0, s.shield - dt);
  s.reaction = Math.max(0, s.reaction - dt);
  for (const effect of s.effects) effect.life -= dt;
  // Effects all start with the same lifetime and are appended in catch order.
  while (s.effects.length && s.effects[0].life <= 0) s.effects.shift();
  const target = input.target === null ? null : clamp(input.target, width);
  const desired = input.direction
    ? Math.sign(input.direction) * 410
    : target === null
      ? 0
      : Math.max(-410, Math.min(410, (target - s.x) * 12));
  const acceleration = desired === 0 ? 3200 : 2800;
  s.velocity +=
    Math.sign(desired - s.velocity) * Math.min(Math.abs(desired - s.velocity), acceleration * dt);
  const oldX = s.x;
  s.x = clamp(s.x + s.velocity * dt, width);
  if (s.x === 44 || s.x === width - 44) s.velocity = 0;
  if (Math.abs(s.velocity) > 20) s.facing = Math.sign(s.velocity);
  s.stride += Math.abs(s.x - oldX) / 32;
  if (s.elapsed >= SNACK_SECONDS - 1e-8) {
    s.elapsed = SNACK_SECONDS;
  }
  s.spawn -= dt;
  if (s.spawn <= 0) {
    const chance = random();
    s.items.push({
      id: s.sequence++,
      x: 24 + random() * (width - 48),
      y: -20,
      speed: 110 + s.elapsed * 2 + random() * 45,
      kind: chance < 0.22 ? 'onion' : chance > 0.91 ? 'star' : 'bone',
    });
    s.spawn = 0.58 - s.elapsed * 0.005;
  }
  const catchY = DACHS_HEIGHT - 77;
  let kept = 0;
  for (const item of s.items) {
    const oldY = item.y;
    item.y += item.speed * dt;
    // Interpolate the dog's position where the falling item crosses the catch line.
    const crossing = (catchY - oldY) / (item.y - oldY);
    const catchX = oldX + (s.x - oldX) * crossing;
    if (oldY < catchY && item.y >= catchY && Math.abs(item.x - catchX) < 39) {
      if (item.kind === 'onion') {
        if (s.shield === 0) {
          s.lives--;
          s.shield = 1.1;
          s.combo = 0;
          s.reaction = 0.42;
          s.reactionKind = 'hurt';
          s.effects.push({ id: item.id, x: item.x, kind: item.kind, life: 0.7, points: 0 });
        }
      } else {
        s.caught++;
        if (item.kind === 'star') s.stars++;
        s.combo++;
        s.bestCombo = Math.max(s.bestCombo, s.combo);
        const bonus = s.combo % SNACK_STREAK_SIZE === 0 ? SNACK_STREAK_BONUS : 0;
        const points = (item.kind === 'star' ? 30 : 10) + bonus;
        s.bonusPoints += bonus;
        s.score += points;
        // A simultaneous treat must not hide the hurt response.
        if (s.reactionKind !== 'hurt' || s.reaction === 0) {
          s.reaction = item.kind === 'star' ? 0.5 : 0.32;
          s.reactionKind = item.kind;
        }
        s.effects.push({ id: item.id, x: item.x, kind: item.kind, life: 0.7, points });
      }
      continue;
    }
    if (oldY < catchY && item.y >= catchY && item.kind !== 'onion') s.combo = 0;
    if (item.y < DACHS_HEIGHT + 25) s.items[kept++] = item;
  }
  s.items.length = kept;
  if (s.effects.length > 12) s.effects.splice(0, s.effects.length - 12);
  s.over = s.lives === 0 || s.elapsed >= SNACK_SECONDS;
}
