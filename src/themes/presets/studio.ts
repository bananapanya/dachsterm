import { tr } from '../../lib/i18n';
import { createTheme } from './create';

// The two finishes in apple.com/kr/imac/'s color selector (silver has one finish).
const finishes = [
  ['Blue', '#547EAE', '#ACBFD8'],
  ['Purple', '#827EB2', '#B8B2CF'],
  ['Pink', '#DE5F7D', '#F3B5C3'],
  ['Orange', '#E3704B', '#F5C1A7'],
  ['Yellow', '#EDD142', '#F5E4AE'],
  ['Green', '#3E935C', '#A4C2AE'],
  ['Silver', '#E3E4E5', '#E3E4E5'],
] as const;

function mix(base: string, tint: string, amount: number) {
  const channels = [1, 3, 5].map((offset) => {
    const a = parseInt(base.slice(offset, offset + 2), 16);
    const b = parseInt(tint.slice(offset, offset + 2), 16);
    return Math.round(a + (b - a) * amount)
      .toString(16)
      .padStart(2, '0');
  });
  return '#' + channels.join('');
}

export const studioThemes = finishes.map(([name, finish, front]) => {
  const paper = mix('#FFFFFF', front, 0.24);
  const ink = mix('#14191F', finish, 0.13);
  const primary = mix(finish, '#101316', 0.66);
  const muted = mix(ink, '#FFFFFF', 0.2);
  return createTheme({
    id: 'studio-' + name.toLowerCase(),
    name: 'Studio ' + name,
    category: 'Studio',
    colorScheme: 'light',
    get description() {
      return tr('themes.studio.description', { name });
    },
    surfaces: [mix(paper, ink, 0.115), paper, mix(paper, ink, 0.055), mix(paper, front, 0.36)],
    text: [ink, muted],
    borders: [mix(paper, finish, 0.55), mix(paper, front, 0.6), mix(finish, '#30353A', 0.59)],
    primary,
    onAction: '#FFFFFF',
    accent: front,
    onAccent: ink,
    interaction: [mix(paper, front, 0.32), mix(paper, front, 0.65), mix(paper, finish, 0.29)],
    status: ['#245734', '#224F71', '#6C4516', '#8A3242'],
    ansi: [
      ink,
      '#942F47',
      '#286541',
      '#785016',
      '#285C99',
      '#75528A',
      '#216868',
      muted,
      '#53606A',
      '#A03250',
      '#326C46',
      '#815319',
      '#37669D',
      '#7F518F',
      '#286E70',
      '#49535B',
    ],
  });
});
