import { tr } from '../../lib/i18n';
import { pixelFoundations } from '../foundations';
import { createTheme } from './create';

// Flat, saturated inks on a few even tones, the way a small sprite palette is built. The outline
// of controls is the ink itself, which the solid drop shadow repeats.
export const pixelLightTheme = createTheme({
  id: 'pixel-light',
  name: 'Pixel Light',
  category: '픽셀',
  colorScheme: 'light',
  get description() {
    return tr('themes.pixel.light');
  },
  foundations: pixelFoundations,
  surfaces: ['#E7DBBF', '#FBF3DD', '#F1E7CE', '#EEE0C0'],
  text: ['#1E2040', '#4A4E69'],
  borders: ['#B8A98B', '#D5CAAE', '#404468'],
  primary: '#1541B6',
  onAction: '#FDF8EA',
  accent: '#F3BA25',
  onAccent: '#1E2040',
  interaction: ['#EDDAB4', '#E2CDA3', '#BDD7F9'],
  status: ['#016129', '#005971', '#7E4A03', '#A50E15'],
  ansi: [
    '#1E2040',
    '#BB0916',
    '#02782E',
    '#8A6004',
    '#1D54C1',
    '#94228F',
    '#06717A',
    '#545769',
    '#575B77',
    '#8B000A',
    '#00581F',
    '#674601',
    '#093995',
    '#6D0F69',
    '#045259',
    '#1E2040',
  ],
});

export const pixelDarkTheme = createTheme({
  id: 'pixel-dark',
  name: 'Pixel Dark',
  category: '픽셀',
  colorScheme: 'dark',
  get description() {
    return tr('themes.pixel.dark');
  },
  foundations: pixelFoundations,
  surfaces: ['#0D0B21', '#1B1835', '#14112B', '#262445'],
  text: ['#F1EBD5', '#BBBBD4'],
  borders: ['#3C3A63', '#2D2B4D', '#8D8DBC'],
  primary: '#5AE6C6',
  onAction: '#0D0B21',
  accent: '#FF68A0',
  onAccent: '#0D0B21',
  interaction: ['#262347', '#302D55', '#003D48'],
  status: ['#73E087', '#7AC8F5', '#F4C855', '#FE898B'],
  ansi: [
    '#050410',
    '#FF777B',
    '#6CE182',
    '#F3D350',
    '#7AA7F9',
    '#E882E1',
    '#61DDE3',
    '#D5D6E8',
    '#9B9BBD',
    '#FEA5A5',
    '#97F4A5',
    '#FBE48D',
    '#A5C5FE',
    '#F4B0ED',
    '#9DEFF3',
    '#F8F5EA',
  ],
});

// The gray-green of a reflective handheld screen. Every ink is a dark tint of it, so the ANSI
// colors differ by hue more than by brightness.
export const pixelPocketTheme = createTheme({
  id: 'pixel-pocket',
  name: 'Pixel Pocket',
  category: '픽셀',
  colorScheme: 'light',
  get description() {
    return tr('themes.pixel.pocket');
  },
  foundations: pixelFoundations,
  surfaces: ['#ADB98B', '#C5CFA3', '#B9C497', '#B3C08E'],
  text: ['#141B09', '#2D391F'],
  borders: ['#869269', '#9FAB81', '#445332'],
  primary: '#0B3A1B',
  onAction: '#CDD7AB',
  accent: '#778855',
  onAccent: '#0D1404',
  interaction: ['#B5BA82', '#AAB179', '#95B982'],
  status: ['#07411C', '#003B52', '#512F00', '#68120F'],
  ansi: [
    '#141B09',
    '#861E19',
    '#15592B',
    '#644803',
    '#1D4682',
    '#6D2961',
    '#00555C',
    '#434B3A',
    '#47513C',
    '#620A09',
    '#043E19',
    '#473100',
    '#0C2F5F',
    '#4D1744',
    '#013B40',
    '#141B09',
  ],
});
