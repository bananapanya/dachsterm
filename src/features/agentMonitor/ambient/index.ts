import { Aquarium } from './aquarium';
import { Aurora } from './aurora';
import { Blocks } from './blocks';
import { seeded } from './canvas';
import { Dominoes } from './dominoes';
import { Fireworks } from './fireworks';
import { Lava } from './lava';
import { Life } from './life';
import { Pond } from './pond';
import { Sand } from './sand';
import type { Ambient } from './types';
import { Warp } from './warp';

export type { Ambient, Mood, Paints, Pulse } from './types';

const SCENES = {
  blocks: (random: () => number) => new Blocks(random),
  sand: (random: () => number) => new Sand(random),
  fireworks: (random: () => number) => new Fireworks(random),
  life: (random: () => number) => new Life(random),
  warp: (random: () => number) => new Warp(random),
  aurora: (random: () => number) => new Aurora(random),
  lava: (random: () => number) => new Lava(random),
  pond: (random: () => number) => new Pond(random),
  aquarium: (random: () => number) => new Aquarium(random),
  dominoes: (random: () => number) => new Dominoes(random),
};
export type AmbientName = keyof typeof SCENES;
export const AMBIENT_NAMES = Object.keys(SCENES) as AmbientName[];

/** Seconds a scene plays before another takes over. */
export const AMBIENT_TURN = 300;

/** A scene other than `current`, picked by `pick` (0 to 1). */
export function nextAmbient(current: AmbientName | null, pick: number): AmbientName {
  const others = AMBIENT_NAMES.filter((name) => name !== current);
  return others[Math.min(others.length - 1, Math.floor(pick * others.length))];
}

/** A new scene of `name`, its chance drawn from `seed`. */
export function createAmbient(name: AmbientName, seed: number): Ambient {
  return SCENES[name](seeded(seed));
}
