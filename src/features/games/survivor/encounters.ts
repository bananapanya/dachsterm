import type { EnemyKind } from './types';

export const SLIME = { hp: 24, speed: 70, damage: 10, xp: 3, radius: 18 } as const;
export const SPAWN = {
  intervalTicks: 60 / 1.4, // Stage 1; later stages retain fractional spawn intervals.
  minDistance: 240,
  ringMin: 600,
  ringMax: 720,
  attempts: 16,
} as const;

export const STAGE = {
  waveTicks: 3600,
  warningTicks: 90,
  eliteTick: 1800,
  bossReward: 40,
} as const;
export const DROP_RULES = {
  goldChance: 0.1,
  healChance: 0.02,
  eliteGold: 15,
  healFraction: 0.2,
} as const;
export const ENEMIES = {
  slime: SLIME,
  bat: { hp: 18, speed: 135, damage: 10, xp: 4, radius: 14 },
  mushroom: { hp: 32, speed: 55, damage: 12, xp: 5, radius: 20 },
  golem: { hp: 100, speed: 45, damage: 18, xp: 8, radius: 28 },
  boar: { hp: 45, speed: 75, damage: 15, xp: 4, radius: 22 },
  giantSlime: { hp: 600, speed: 55, damage: 20, xp: 40, radius: 42 },
  armoredBoar: { hp: 1000, speed: 70, damage: 25, xp: 40, radius: 38 },
  boss: { hp: 3000, speed: 75, damage: 25, xp: 0, radius: 48 },
} as const;
export const ENEMY_RULES = {
  mushroom: {
    range: 300,
    trigger: 360,
    cooldown: 180,
    warning: 30,
    projectileSpeed: 160,
    damage: 10,
  },
  boar: { trigger: 420, cooldown: 180, warning: 42, charge: 36, speed: 300, recovery: 60 },
  giantSlime: { trigger: 420, cooldown: 240, warning: 48, radius: 100, recovery: 48 },
  armoredBoar: { trigger: 600, cooldown: 240, warning: 48, charge: 48, speed: 330, recovery: 72 },
  boss: {
    trigger: 520,
    chargeWarning: 54,
    charge: 54,
    chargeSpeed: 320,
    recovery: 72,
    shootWarning: 48,
    projectileSpeed: 160,
    projectileDamage: 15,
    spread: (Math.PI * 2) / 3,
    leapWarning: 60,
    leapRadius: 110,
    leapDamage: 30,
    landingShots: 8,
    leapRecovery: 90,
    enrageTick: 5400,
  },
  projectileRadius: 8,
  projectileLifetime: 180,
} as const;

export function isElite(kind: EnemyKind): boolean {
  return kind === 'giantSlime' || kind === 'armoredBoar';
}
export function stageParameters(index: number) {
  const n = Math.max(0, index - 1);
  const b = Math.max(0, index / 3 - 1);
  return {
    spawnRate: Math.min(5.8, 1.4 + 0.6 * n),
    hpScale: Math.min(20, 1 + 0.18 * n + 0.015 * n * n),
    damageScale: Math.min(3, 1 + 0.06 * n),
    xpScale: Math.min(2.5, 1 + 0.15 * n),
    bossHpScale: Math.min(10, 1 + 1.15 * b),
    bossDamageScale: Math.min(3, 1 + 0.15 * b),
  };
}
export function stageEnemyKind(index: number, roll: number): EnemyKind {
  const weights =
    index === 1
      ? [85, 15, 0, 0, 0]
      : index === 2
        ? [60, 25, 15, 0, 0]
        : index === 3
          ? [40, 30, 20, 0, 10]
          : index === 4
            ? [20, 25, 25, 30, 0]
            : [
                [30, 20, 25, 10, 15], // Forest: soft crowds and spores.
                [15, 25, 20, 20, 20], // Ruins: balanced mixed encounters.
                [15, 35, 15, 25, 10], // Cavern: wings and stone.
                [25, 15, 15, 15, 30], // Snow: charging packs.
              ][Math.floor((index - 1) / 3) % 4];
  const kinds: EnemyKind[] = ['slime', 'bat', 'mushroom', 'golem', 'boar'];
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i];
    if (roll * 100 < sum) return kinds[i];
  }
  return 'boar';
}
export function stageElite(index: number): EnemyKind | null {
  if (index % 2 !== 0 || index % 3 === 0) return null;
  return index % 6 === 2 ? 'giantSlime' : 'armoredBoar';
}

/** One minute alternates exploration, pressure, an elite/recovery window, and a final rush. */
export function waveBeat(ticks: number) {
  const seconds = ticks / 60;
  if (seconds < 12) return { label: 'games.survivorWave.scout', rate: 1 } as const;
  if (seconds < 28) return { label: 'games.survivorWave.pack', rate: 1.25 } as const;
  if (seconds < 39) return { label: 'games.survivorWave.breathe', rate: 0.55 } as const;
  if (seconds < 50) return { label: 'games.survivorWave.pack', rate: 1.15 } as const;
  return { label: 'games.survivorWave.surge', rate: 1.55 } as const;
}
