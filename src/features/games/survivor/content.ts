import { tr } from '../../../lib/i18n';
import type { AbilityId, EvolutionId, SurvivorStats, WeaponId } from './types';

export const SURVIVOR_CONTENT_VERSION = 5;
export const TICKS_PER_SECOND = 60;
export const FIXED_STEP = 1 / TICKS_PER_SECOND;
export const MAX_CATCH_UP_TICKS = 5;
export const MAX_LEVEL = 40;
export const LIMITS = {
  enemies: 180,
  elites: 2,
  bosses: 1,
  enemyProjectiles: 100,
  drops: 250,
  attacks: 240,
} as const;
export const MAX_SLOTS = 4;
export const MAX_RANK = 5;
export const MAX_EVOLUTIONS = 2;
export const EVOLUTION_TICK = 180 * TICKS_PER_SECOND;
export const CARD_REWARDS = { healFraction: 0.25, gold: 8 } as const;

// Logical dimensions are independent of CSS pixels. The future renderer should
// scale this view uniformly; resizing must not change combat or spawn distances.
export const WORLD = { width: 3200, height: 3200 } as const;
export const VIEW = { width: 960, height: 540 } as const;
export const DASH = { ticks: 12, cooldown: 240, speed: 630 } as const;
export const PLAYER_RADIUS = 20;
export const INVULNERABLE_TICKS = 45;
export const RECOIL_SPEED = 120;
export const RECOIL_DECAY = 0.75;
export const BASE_STATS: Readonly<SurvivorStats> = {
  maxHp: 100,
  moveSpeed: 210,
  armor: 0,
  pickupRadius: 64,
  attackBonus: 0,
  cooldownReduction: 0,
  experienceBonus: 0,
  goldBonus: 0,
};
export const BITE = { damage: 18, radius: 90, halfAngle: Math.PI / 3, cooldownTicks: 51 } as const;
export const RANK_DAMAGE = [1, 1.3, 1.65, 2.05, 2.5] as const;
export const WEAPON_IDS: readonly WeaponId[] = [
  'bite',
  'boomerang',
  'wave',
  'orbit',
  'trail',
  'acorn',
  'spark',
  'quill',
];
export const WEAPONS = {
  spark: {
    get name() {
      return tr('games.survivorSkill.spark');
    },
    damage: 17,
    cooldownTicks: 113,
    unlocked: true,
  },
  quill: {
    get name() {
      return tr('games.survivorSkill.quill');
    },
    damage: 12,
    cooldownTicks: 77,
    unlocked: true,
  },
  bite: {
    get name() {
      return tr('games.content.chomp');
    },
    damage: BITE.damage,
    cooldownTicks: BITE.cooldownTicks,
    unlocked: true,
  },
  boomerang: {
    get name() {
      return tr('games.content.boneBoomerang');
    },
    damage: 16,
    cooldownTicks: 84,
    unlocked: true,
  },
  wave: {
    get name() {
      return tr('games.content.barkWave');
    },
    damage: 22,
    cooldownTicks: 156,
    unlocked: true,
  },
  orbit: {
    get name() {
      return tr('games.content.guardianOrb');
    },
    damage: 10,
    cooldownTicks: 60,
    unlocked: true,
  },
  trail: {
    get name() {
      return tr('games.content.pawprintTrail');
    },
    damage: 6,
    cooldownTicks: 72,
    unlocked: false,
  },
  acorn: {
    get name() {
      return tr('games.content.acornShower');
    },
    damage: 26,
    cooldownTicks: 120,
    unlocked: false,
  },
} as const;
export const ABILITY_IDS: readonly AbilityId[] = [
  'fangs',
  'tail',
  'heart',
  'fur',
  'feet',
  'nose',
  'wisdom',
  'luck',
];
export const ABILITIES = {
  fangs: {
    get name() {
      return tr('games.content.sharpTeeth');
    },
    perRank: 0.1,
  },
  tail: {
    get name() {
      return tr('games.content.quickTail');
    },
    perRank: 0.08,
  },
  heart: {
    get name() {
      return tr('games.content.strongHeart');
    },
    perRank: 15,
  },
  fur: {
    get name() {
      return tr('games.content.softFur');
    },
    perRank: 1,
  },
  feet: {
    get name() {
      return tr('games.content.quickPaws');
    },
    perRank: 0.05,
  },
  nose: {
    get name() {
      return tr('games.content.keenNose');
    },
    perRank: 0.25,
  },
  wisdom: {
    get name() {
      return tr('games.content.smartDachs');
    },
    perRank: 0.1,
  },
  luck: {
    get name() {
      return tr('games.content.luckyFeet');
    },
    perRank: 0.15,
  },
} as const;
export const EVOLUTIONS: Readonly<
  Record<
    EvolutionId,
    {
      name: string;
      weapon: WeaponId;
      ability: AbilityId;
      multiplier: number;
    }
  >
> = {
  'storm-crown': {
    get name() {
      return tr('games.survivorSkill.stormCrown');
    },
    weapon: 'spark',
    ability: 'wisdom',
    multiplier: 1.35,
  },
  'gale-wings': {
    get name() {
      return tr('games.survivorSkill.galeWings');
    },
    weapon: 'quill',
    ability: 'feet',
    multiplier: 1.25,
  },
  'king-bite': {
    get name() {
      return tr('games.content.kingChomp');
    },
    weapon: 'bite',
    ability: 'fangs',
    multiplier: 1.6,
  },
  'golden-bone': {
    get name() {
      return tr('games.content.goldenBone');
    },
    weapon: 'boomerang',
    ability: 'tail',
    multiplier: 1.4,
  },
  'lion-roar': {
    get name() {
      return tr('games.content.lionRoar');
    },
    weapon: 'wave',
    ability: 'fur',
    multiplier: 1.5,
  },
};
export const WEAPON_RULES = {
  targetRadius: 520,
  boomerangSpeed: 420,
  boomerangRadius: 12,
  boomerangRepeatDelay: 30,
  waveDuration: 18,
  waveRepeatDelay: 24,
  waveKnockback: 180,
  orbitRadius: 95,
  ballRadius: 14,
  sharedHitInterval: 30,
  acornDelay: 30,
  acornEffectDuration: 6,
} as const;

export function cooldownFactor(stats: SurvivorStats): number {
  return Math.max(0.5, 1 - stats.cooldownReduction);
}

function attackRadius(id: WeaponId, tier: number, evolved: boolean) {
  switch (id) {
    case 'spark':
      return evolved ? 210 : 150;
    case 'bite':
      return evolved ? 150 : [90, 105, 125][tier];
    case 'wave':
      return [150, 180, 220][tier];
    case 'trail':
      return tier === 2 ? 85 : 65;
    case 'acorn':
      return 70;
    case 'quill':
      return 7;
    case 'orbit':
      return WEAPON_RULES.ballRadius;
    case 'boomerang':
      return WEAPON_RULES.boomerangRadius;
  }
}
function attackCount(id: WeaponId, rank: number, tier: number, evolved: boolean) {
  if (id === 'spark') return evolved ? 6 : 2 + Math.floor(rank / 2);
  if (id === 'quill') return evolved ? 9 : 3 + tier * 2;
  return id === 'boomerang' || id === 'orbit' || id === 'acorn' ? 1 + tier : 1;
}

/** Attack parameters are sampled at launch, except orbit's live contact stats. */
export function weaponParameters(
  id: WeaponId,
  rank: number,
  evolved: boolean,
  stats: SurvivorStats,
) {
  const tier = rank >= 5 ? 2 : rank >= 3 ? 1 : 0;
  const evolution = Object.values(EVOLUTIONS).find((e) => e.weapon === id);
  const damage = Math.round(
    WEAPONS[id].damage *
      RANK_DAMAGE[rank - 1] *
      (evolved && evolution ? evolution.multiplier : 1) *
      (1 + stats.attackBonus),
  );
  return {
    damage,
    cooldownTicks:
      id === 'orbit'
        ? WEAPONS[id].cooldownTicks * cooldownFactor(stats)
        : Math.ceil(WEAPONS[id].cooldownTicks * cooldownFactor(stats)),
    radius: attackRadius(id, tier, evolved),
    halfAngle: evolved && id === 'bite' ? Math.PI / 2 : BITE.halfAngle,
    count: attackCount(id, rank, tier, evolved),
    range: id === 'boomerang' ? (evolved ? 520 : 420) : 0,
    durationTicks: id === 'trail' ? (rank >= 3 ? 240 : 180) : 0,
    repeats: evolved && (id === 'boomerang' || id === 'wave') ? 1 : 0,
  };
}
export {
  SLIME,
  SPAWN,
  STAGE,
  DROP_RULES,
  ENEMIES,
  ENEMY_RULES,
  isElite,
  stageParameters,
  stageEnemyKind,
  stageElite,
} from './encounters';

export function xpToNextLevel(level: number): number {
  if (level >= MAX_LEVEL) return 0;
  const n = Math.max(1, Math.floor(level)) - 1;
  return 6 + 3 * n + Math.floor((n * n) / 4);
}
