import { tr } from '../../lib/i18n';
import { createTheme } from './create';

// Rear and front swatches from Apple's iMac selector, followed by the frame tone.
// A richer tint of each finish gives the outer bands depth, even for pale yellow and silver.
const finishes = [
  ['Blue', '#547EAE', '#ACBFD8', '#C6DBEF'],
  ['Purple', '#827EB2', '#B8B2CF', '#DAD3EB'],
  ['Pink', '#DE5F7D', '#F3B5C3', '#F5CEDA'],
  ['Orange', '#E3704B', '#F5C1A7', '#F3D3BD'],
  ['Yellow', '#EDD142', '#F5E4AE', '#F0DFA4'],
  ['Green', '#3E935C', '#A4C2AE', '#C6DFCE'],
  ['Silver', '#E3E4E5', '#E3E4E5', '#D9DEE2'],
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

export const studioThemes = finishes.map(([name, finish, front, frame]) => {
  const paper = mix('#FFFFFF', front, 0.26);
  const ink = mix('#14191F', finish, 0.13);
  const primary = mix(finish, '#101316', 0.71);
  const muted = mix(ink, '#FFFFFF', 0.14);
  const selectionTint = mix(finish, primary, 0.55);
  return createTheme({
    id: 'studio-' + name.toLowerCase(),
    name: 'Studio ' + name,
    category: 'Studio',
    colorScheme: 'light',
    get description() {
      return tr('themes.studio.description', { name });
    },
    surfaces: [frame, paper, mix(paper, frame, 0.5), mix(paper, frame, 0.75)],
    text: [ink, muted],
    borders: [mix(paper, finish, 0.55), mix(paper, front, 0.6), mix(finish, '#30353A', 0.59)],
    primary,
    onAction: '#FFFFFF',
    accent: front,
    onAccent: ink,
    interaction: [frame, mix(frame, ink, 0.08), mix(frame, selectionTint, 0.24)],
    status: ['#204D30', '#1D4765', '#623E13', '#7D2B3C'],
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
