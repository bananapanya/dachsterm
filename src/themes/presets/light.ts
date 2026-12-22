import { tr } from '../../lib/i18n';
import type { ThemeDefinition } from '../contract';
import { foundations } from '../foundations';
// The original cream paper and canvas, with a warmer parchment edge around the window.
const surface = { app: '#F1E7D3', panel: '#FFFCF5', subtle: '#F7F2E7', header: '#F1EADB' };
const text = {
  primary: '#263447',
  secondary: '#4F5960',
  onAction: '#FFFFFF',
  onStatus: surface.panel,
  disabled: '#606970',
};
const status = { success: '#376F45', info: '#286F6D', warning: '#A24E0C', error: '#B54137' };
export const lightTheme = {
  id: 'pms-retro-light',
  name: 'DachsTerm Classic',
  get description() {
    return tr('themes.light.currentWarmCreamColorDefault');
  },
  category: '기본',
  colorScheme: 'light',
  foundations,
  color: {
    surface,
    text,
    status,
    border: {
      default: '#D8D0C0',
      subtle: '#E3DCCD',
      input: '#8B8271',
      frameTop: '#D8D0C0',
      frameBottom: '#D8D0C0',
    },
    action: {
      primary: '#315F83',
      default: surface.panel,
      hover: '#EAE3D5',
      active: '#DFD7C8',
      selected: '#DCE8F2',
      disabled: '#EEE8DD',
      focus: '#315F83',
      accent: '#D9AA42',
      onAccent: text.primary,
    },
    focus: { ring: '#315F83' },
    overlay: { backdrop: '#26344718' },
    document: { paper: '#FFFFFF', ink: '#1F2328' },
  },
  terminal: {
    background: surface.panel,
    foreground: text.primary,
    cursor: '#315F83',
    cursorAccent: surface.panel,
    selectionBackground: '#DCE8F2',
    selectionForeground: text.primary,
    black: text.primary,
    red: '#B54137',
    green: '#468150',
    yellow: '#87600D',
    blue: '#387AAC',
    magenta: '#80519C',
    cyan: '#2E807E',
    white: '#606970',
    brightBlack: '#58626C',
    brightRed: '#A92F27',
    brightGreen: '#296739',
    brightYellow: '#765008',
    brightBlue: '#235F8D',
    brightMagenta: '#70428E',
    brightCyan: '#1D6462',
    brightWhite: '#4B535C',
  },
  chart: {
    series: ['#315F83', status.success, '#80519C', status.warning],
    axis: text.secondary,
    grid: '#D8D0C0',
    tooltip: surface.panel,
    tooltipText: text.primary,
  },
} satisfies ThemeDefinition;
