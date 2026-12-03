import { tr } from '../../lib/i18n';
export type Biome = 'forest' | 'ruins' | 'cave' | 'snow';
export type EnemyKind = 'spike' | 'hopper' | 'bat' | 'boar';
export type Platform = {
  id: number;
  x: number;
  y: number;
  width: number;
  kind: 'stone' | 'moving' | 'crumble';
  travel?: number;
  phase?: number;
};
export type Span = { x: number; width: number };
export type Level = {
  seed: number;
  index: number;
  biome: Biome;
  name: string;
  hint: string;
  end: number;
  goal: number;
  arena: { start: number; end: number; bossX: number; name: string };
  gaps: Span[];
  spikes: Span[];
  platforms: Platform[];
  springs: number[];
  ice: Span[];
  vents: { x: number; phase: number }[];
  gates: { id: number; x: number; switchX: number }[];
  checkpoints: number[];
  enemies: { x: number; kind: EnemyKind; range: number }[];
  treats: { x: number; y: number; stamp?: boolean }[];
  chunks: { x: number; kind: string }[];
};
export const BIOMES: { id: Biome; name: string; hint: string }[] = [
  {
    id: 'forest',
    get name() {
      return tr('games.adventureLevels.windForest');
    },
    get hint() {
      return tr('games.adventureLevels.jumpingSlimeWithBigMushrooms');
    },
  },
  {
    id: 'ruins',
    get name() {
      return tr('games.adventureLevels.waterPathRuins');
    },
    get hint() {
      return tr('games.adventureLevels.stepOnTheMovingPlatform');
    },
  },
  {
    id: 'cave',
    get name() {
      return tr('games.adventureLevels.mudCave');
    },
    get hint() {
      return tr('games.adventureLevels.passWhenTheSteamSubsides');
    },
  },
  {
    id: 'snow',
    get name() {
      return tr('games.adventureLevels.snowWindPass');
    },
    get hint() {
      return tr('games.adventureLevels.slowerMovementOnIceWatch');
    },
  },
];
export function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const randomAdventureSeed = () => Math.floor(Math.random() * 0x100000000) >>> 0;
// Each 480-unit chunk reserves safe entry/exit zones. Gaps <= 135 are below the
// 190-unit running jump range; springs bridge their own 160-unit gap. Bonus routes
// never replace the traversable ground path. Seed+index fully determine a level.
export function generateLevel(seed: number, index = 0): Level {
  const safeIndex = Math.max(0, Math.floor(index));
  const biome = BIOMES[safeIndex % BIOMES.length];
  const random = seededRandom((seed >>> 0) ^ Math.imul(safeIndex + 1, 0x9e3779b9));
  const options = {
    forest: ['spring', 'steps', 'gap', 'patrol', 'crumble'],
    ruins: ['moving', 'switch', 'steps', 'gap', 'crumble'],
    cave: ['vent', 'crumble', 'gap', 'steps', 'patrol'],
    snow: ['ice', 'spring', 'gap', 'moving', 'patrol'],
  }[biome.id];
  const l: Level = {
    seed: seed >>> 0,
    index: safeIndex,
    biome: biome.id,
    get name() {
      return biome.name;
    },
    get hint() {
      return biome.hint;
    },
    end: 4780,
    goal: 4640,
    arena: {
      start: 3650,
      end: 4460,
      bossX: 4170,
      get name() {
        const names = [
          'games.adventureLevels.mossForestGuardian',
          'games.adventureLevels.guardianOfTheRuins',
          'games.adventureLevels.theShellKing',
          'games.adventureLevels.frostKing',
        ] as const;
        return tr(names[safeIndex % names.length]);
      },
    },
    gaps: [],
    spikes: [],
    platforms: [],
    springs: [],
    ice: [],
    vents: [],
    gates: [],
    checkpoints: [1620, 2580, 3550],
    enemies: [{ x: 490, kind: biome.id === 'snow' ? 'boar' : 'spike', range: 65 }],
    treats: [{ x: 300, y: 30 }],
    chunks: [],
  };
  const platform = (
    x: number,
    y: number,
    width: number,
    kind: Platform['kind'] = 'stone',
    travel = 0,
  ) =>
    l.platforms.push({
      id: l.platforms.length,
      x,
      y,
      width,
      kind,
      travel,
      phase: random() * Math.PI * 2,
    });
  for (let i = 0; i < 6; i++) {
    const x = 650 + i * 480;
    // First two chunks teach the biome's signature mechanics; later chunks are sampled.
    const kind = i < 2 ? options[i] : options[Math.floor(random() * options.length)];
    l.chunks.push({ x, kind });
    if (kind === 'gap') {
      const width = 110 + Math.floor(random() * 26);
      l.gaps.push({ x: x + 210, width });
      l.treats.push({ x: x + 250, y: 95 });
    } else if (kind === 'spring') {
      l.springs.push(x + 150);
      l.gaps.push({ x: x + 225, width: 160 });
      l.treats.push({ x: x + 280, y: 180 });
    } else if (kind === 'moving') {
      platform(x + 170, 65, 130, 'moving', 65);
      platform(x + 345, 125, 110);
      l.spikes.push({ x: x + 250, width: 45 });
      l.treats.push({ x: x + 380, y: 155 });
    } else if (kind === 'switch') {
      l.gates.push({ id: l.gates.length, x: x + 330, switchX: x + 240 });
      l.treats.push({ x: x + 380, y: 35 });
    } else if (kind === 'vent') {
      l.vents.push({ x: x + 220, phase: random() * 3.6 });
      platform(x + 150, 90, 170);
      l.treats.push({ x: x + 235, y: 125 });
    } else if (kind === 'ice') {
      l.ice.push({ x: x + 70, width: 340 });
      l.spikes.push({ x: x + 250, width: 45 });
      l.treats.push({ x: x + 270, y: 105 });
    } else if (kind === 'crumble') {
      platform(x + 115, 60, 120, 'crumble');
      platform(x + 280, 115, 120, 'crumble');
      l.treats.push({ x: x + 335, y: 150 });
    } else if (kind === 'steps') {
      platform(x + 100, 60, 120);
      platform(x + 270, 120, 120);
      l.spikes.push({ x: x + 240, width: 45 });
      l.treats.push({ x: x + 330, y: 155 });
    }
    // Three optional high routes per stage. Replace the elevated snack when the
    // chunk already has one, and use a jumping pickup on open patrol stretches.
    if (i % 2 === 0) {
      const prize = l.treats[l.treats.length - 1];
      if (prize.x > x && prize.y > 60) prize.stamp = true;
      else l.treats.push({ x: x + 300, y: 115, stamp: true });
    }
    const enemyKinds: EnemyKind[] =
      biome.id === 'forest'
        ? ['spike', 'hopper']
        : biome.id === 'ruins'
          ? ['hopper', 'spike']
          : biome.id === 'cave'
            ? ['bat', 'hopper']
            : ['boar', 'bat'];
    // Enemy patrols are wholly inside their safe approach zone, away from pits/checkpoints.
    const enemyKind = enemyKinds[Math.floor(random() * enemyKinds.length)];
    l.enemies.push({
      x: x + (enemyKind === 'boar' ? 100 : 80),
      range: enemyKind === 'boar' ? 40 : 20,
      kind: enemyKind,
    });
    l.treats.push({ x: x + 430, y: 30 });
  }
  return l;
}
export function platformPosition(p: Platform, elapsed: number) {
  return {
    ...p,
    x: p.x + (p.kind === 'moving' ? Math.sin(elapsed * 1.5 + (p.phase ?? 0)) * (p.travel ?? 0) : 0),
  };
}
export function ventPhase(elapsed: number, phase: number): 'quiet' | 'warning' | 'active' {
  const t = (elapsed + phase) % 3.6;
  return t < 1.9 ? 'quiet' : t < 2.5 ? 'warning' : 'active';
}
export function groundSegments(level: Level) {
  let start = 0;
  const segments: { x: number; end: number }[] = [];
  for (const gap of level.gaps) {
    segments.push({ x: start, end: gap.x });
    start = gap.x + gap.width;
  }
  segments.push({ x: start, end: level.end });
  return segments;
}
