import type { Adventure } from './adventureEngine';
import { seededRandom, type Biome } from './adventureLevels';

export const trails = {
  easy: { health: 6, warning: 1.22, opening: 2.2, immunity: 1.8, patrol: 0.82 },
  normal: { health: 8, warning: 0.95, opening: 1.65, immunity: 1.25, patrol: 1 },
  hard: { health: 10, warning: 0.72, opening: 1.22, immunity: 1.0, patrol: 1.16 },
};
export type Trail = keyof typeof trails;
type Move = 'charge' | 'leap' | 'roots' | 'flood' | 'quake' | 'hail';
const patterns: Record<Biome, readonly Move[]> = {
  forest: ['charge', 'roots', 'leap', 'roots'],
  ruins: ['flood', 'leap', 'charge', 'flood'],
  cave: ['leap', 'quake', 'charge', 'quake'],
  snow: ['hail', 'charge', 'leap', 'hail'],
};

export type Guardian = {
  x: number;
  y: number;
  fromX: number;
  targetX: number;
  direction: number;
  health: number;
  maxHealth: number;
  mode: 'dormant' | 'intro' | 'windup' | 'charge' | 'leap' | 'cast' | 'recover' | 'defeated';
  move: Move;
  timer: number;
  duration: number;
  cycle: number;
  followUp: boolean;
  shield: number;
  lastBite: number;
};
export function newGuardian(x: number, trail: Trail): Guardian {
  return {
    x,
    y: 0,
    fromX: x,
    targetX: x,
    direction: -1,
    health: trails[trail].health,
    maxHealth: trails[trail].health,
    mode: 'dormant',
    move: 'charge',
    timer: 0,
    duration: 0,
    cycle: 0,
    followUp: false,
    shield: 0,
    lastBite: -1,
  };
}
export const enraged = (b: Guardian) => b.health > 0 && b.health * 2 <= b.maxHealth;
function enter(b: Guardian, mode: Guardian['mode'], duration: number) {
  b.mode = mode;
  b.timer = duration;
  b.duration = duration;
}
function warn(s: Adventure) {
  const b = s.boss;
  const pattern = patterns[s.level.biome];
  // Teach the first three moves in order. After that, keep the signature attack
  // in rotation and vary the approach according to distance and the map seed.
  if (b.cycle < 3) b.move = pattern[b.cycle];
  else if (b.cycle % 2 && b.move !== pattern[3]) b.move = pattern[3];
  else {
    const options = pattern.slice(0, 3).filter((move) => move !== b.move);
    const random = seededRandom(s.level.seed ^ Math.imul(b.cycle, 0x9e3779b9));
    b.move =
      Math.abs(s.x - b.x) > 350 && options.includes('leap')
        ? 'leap'
        : options[Math.floor(random() * options.length)];
  }
  b.cycle++;
  b.fromX = b.x;
  b.direction = s.x < b.x ? -1 : 1;
  const arena = s.level.arena;
  const target = b.move === 'charge' ? s.x + b.direction * 115 : s.x;
  b.targetX = Math.max(arena.start + 80, Math.min(arena.end - 80, target));
  enter(b, 'windup', trails[s.trail].warning * (enraged(b) ? 0.84 : 1));
}
function finishMove(s: Adventure) {
  const b = s.boss;
  if (enraged(b) && !b.followUp) {
    b.followUp = true;
    warn(s);
  } else {
    b.followUp = false;
    enter(b, 'recover', trails[s.trail].opening);
  }
}
type Hazard = {
  x: number;
  y: number;
  halfWidth: number;
  height: number;
  active: boolean;
};
// Draw and collide against the same timed shapes. Targeted attacks lock their
// positions at the beginning of the warning and never track a dodging player.
export function guardianHazards(b: Guardian): Hazard[] {
  if (b.mode !== 'windup' && b.mode !== 'cast') return [];
  const t = b.mode === 'cast' ? b.duration - b.timer : -b.timer;
  const zones: Hazard[] = [];
  function zone(
    x: number,
    y: number,
    halfWidth: number,
    height: number,
    start: number,
    end: number,
  ) {
    if (t < end) zones.push({ x, y, halfWidth, height, active: t >= start });
  }
  switch (b.move) {
    case 'roots':
      for (let i = 0; i < 3; i++) {
        zone(b.targetX + b.direction * i * 80, 0, 25, 55, i * 0.24, i * 0.24 + 0.46);
      }
      break;
    case 'flood':
      zone(b.targetX, 0, 43, 245, 0, 0.62);
      zone(b.targetX - 142, 0, 32, 245, 0.72, 1.34);
      zone(b.targetX + 142, 0, 32, 245, 0.72, 1.34);
      break;
    case 'quake':
      for (const side of [-1, 1]) {
        zone(b.fromX + side * (42 + Math.max(0, t) * 325), 0, 21, 34, 0, 2.05);
      }
      break;
    case 'hail':
      // The second snowball passes overhead if the player stays on the ground.
      for (const [delay, y] of [
        [0, 0],
        [0.78, 86],
      ]) {
        zone(
          b.fromX + b.direction * (60 + Math.max(0, t - delay) * 340),
          y,
          20,
          40,
          delay,
          delay + 2,
        );
      }
      break;
  }
  return zones;
}
export function stepGuardian(s: Adventure, dt: number) {
  const b = s.boss;
  const arena = s.level.arena;
  if (b.health <= 0) return;
  if (b.mode === 'dormant') {
    if (s.x < arena.start) return;
    s.checkpoint = Math.max(s.checkpoint, arena.start - 100);
    enter(b, 'intro', 0.95);
  }
  s.x = Math.max(arena.start + 24, Math.min(arena.end - 24, s.x));
  b.timer = Math.max(0, b.timer - dt);
  b.shield = Math.max(0, b.shield - dt);
  if (b.mode === 'intro' || b.mode === 'recover') {
    if (b.timer === 0) warn(s);
    return;
  }
  if (b.mode === 'windup') {
    if (b.timer > 0) return;
    if (b.move === 'charge') {
      const speed = enraged(b) ? 640 : 540;
      enter(b, 'charge', Math.max(0.18, Math.abs(b.targetX - b.fromX) / speed));
    } else if (b.move === 'leap') {
      enter(b, 'leap', 0.86);
    } else {
      const duration = { roots: 0.94, flood: 1.34, quake: 2.05, hail: 2.78 }[b.move];
      enter(b, 'cast', duration);
    }
    return;
  }
  if (b.mode === 'charge' || b.mode === 'leap') {
    const fraction = 1 - b.timer / b.duration;
    b.x = b.fromX + (b.targetX - b.fromX) * fraction;
    b.y = b.mode === 'leap' ? 4 * 140 * fraction * (1 - fraction) : 0;
  }
  if (b.timer === 0) finishMove(s);
}

type Feedback = (x: number, y: number, kind: 'victory' | 'boss' | 'guard' | 'warning') => void;
export function fightGuardian(
  s: Adventure,
  previous: Adventure,
  dt: number,
  damage: (x: number) => void,
  effect: Feedback,
  impact: (strong?: boolean) => void,
) {
  const b = s.boss;
  stepGuardian(s, dt);
  if (b.mode === 'windup' && b.cycle !== previous.boss.cycle) effect(b.x, b.y + 88, 'warning');
  if (b.health === 0 || b.mode === 'dormant') return;
  const stomp =
    Math.abs(s.x - b.x) < 65 &&
    s.velocity <= 0 &&
    previous.y >= previous.boss.y + 66 &&
    s.y <= b.y + 68 &&
    !previous.grounded;
  const ahead = (b.x - s.x) * s.facing;
  const bite =
    s.attack > 0 &&
    b.lastBite !== s.attackId &&
    ahead > 0 &&
    ahead < 137 &&
    Math.abs(s.y + 28 - (b.y + 32)) < 53;
  const striking = b.mode === 'charge' || b.mode === 'leap' || b.mode === 'cast';
  if (stomp && b.mode !== 'recover' && s.trail !== 'easy') {
    // A closed shell throws the player off. During the attack its raised
    // spines also hurt: bouncing in place cannot bypass every ground hazard.
    effect(b.x, b.y + 65, 'guard');
    if (striking) damage(b.x);
    s.vx = (s.x < b.x ? -1 : 1) * 285;
    s.hurt = Math.max(s.hurt, 0.18);
  }
  if (stomp) {
    s.y = b.y + 69;
    s.velocity = b.mode === 'recover' || s.trail === 'easy' ? 490 : 300;
    s.grounded = false;
    s.platformId = null;
    s.stomping = false;
    s.coyote = 0;
    s.bounce = 0.22;
  }
  if (bite && b.mode !== 'recover') {
    b.lastBite = s.attackId;
    effect(b.x, b.y + 50, 'guard');
  }
  if (b.mode === 'recover' && (stomp || bite) && b.shield === 0) {
    b.health = Math.max(0, b.health - (stomp ? 2 : 1));
    b.shield = 0.36;
    b.lastBite = s.attackId;
    effect(b.x, b.y + 50, 'boss');
    impact(stomp);
    if (b.health === 0) {
      b.mode = 'defeated';
      s.score += 500;
      s.health = Math.min(5, s.health + 2);
      effect(b.x, b.y + 50, 'victory');
      impact(true);
    }
  }
  if (!stomp && striking && Math.abs(s.x - b.x) < 64 && s.y < b.y + 65 && s.y + 55 > b.y)
    damage(b.x);
  for (const h of guardianHazards(b)) {
    if (
      h.active &&
      Math.abs(s.x - h.x) < h.halfWidth + 16 &&
      s.y < h.y + h.height &&
      s.y + 55 > h.y
    )
      damage(h.x);
  }
}
