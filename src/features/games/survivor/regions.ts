import { tr } from '../../../lib/i18n';
export const REGIONS = [
  {
    get name() {
      return tr('games.scenery.sunlitPath');
    },
    get subtitle() {
      return tr('games.scenery.flowerFieldAndOldCampsite');
    },
    accent: 'green',
  },
  {
    get name() {
      return tr('games.scenery.mossyRuins');
    },
    get subtitle() {
      return tr('games.scenery.forgottenGardenPath');
    },
    accent: 'cyan',
  },
  {
    get name() {
      return tr('games.scenery.crystalCavern');
    },
    get subtitle() {
      return tr('games.scenery.purpleVeinAndStarPatterned');
    },
    accent: 'magenta',
  },
  {
    get name() {
      return tr('games.scenery.snowWindPass');
    },
    get subtitle() {
      return tr('games.scenery.snowCoveredPinesAndExploration');
    },
    accent: 'blue',
  },
] as const;

export function regionForStage(stage: number) {
  const chapter = Math.floor((stage - 1) / 3);
  return { ...REGIONS[chapter % REGIONS.length], chapter, biome: chapter % REGIONS.length };
}
