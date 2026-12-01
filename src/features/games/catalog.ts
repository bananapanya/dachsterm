import { tr } from '../../lib/i18n';
export const games = [
  {
    id: 'blocks',
    get title() {
      return tr('games.catalog.blockPuzzle');
    },
  },
  {
    id: 'snake',
    get title() {
      return tr('games.catalog.snake');
    },
  },
  { id: 'tiles', title: '2048' },
  {
    id: 'mines',
    get title() {
      return tr('games.catalog.minesweeper');
    },
  },
  {
    id: 'snack',
    get title() {
      return tr('games.catalog.dachssSnackTime');
    },
  },
  {
    id: 'adventure',
    get title() {
      return tr('games.catalog.dachssAdventure');
    },
  },
  {
    id: 'survivor',
    get title() {
      return tr('games.catalog.dachsSurvivor');
    },
  },
] as const;

export type GameId = (typeof games)[number]['id'];
