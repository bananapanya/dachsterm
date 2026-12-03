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
    id: 'scent',
    get title() {
      return tr('games.scent.name');
    },
  },
  {
    id: 'survivor',
    get title() {
      return tr('games.survivorGame.dachsSurvivor');
    },
  },
  {
    id: 'chess',
    get title() {
      return tr('games.board.chess');
    },
  },
  {
    id: 'janggi',
    get title() {
      return tr('games.board.janggi');
    },
  },
  {
    id: 'othello',
    get title() {
      return tr('games.board.othello');
    },
  },
] as const;

export type GameId = (typeof games)[number]['id'];
