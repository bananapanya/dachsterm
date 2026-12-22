import { tr } from '../../lib/i18n';
import { monoFoundations } from '../foundations';
import { createTheme } from './create';

export const terminalLightTheme = createTheme({
  id: 'terminal-light',
  name: 'Terminal Light',
  category: '터미널',
  colorScheme: 'light',
  get description() {
    return tr('themes.monochrome.light');
  },
  foundations: monoFoundations,
  surfaces: ['#E6E6E6', '#FFFFFF', '#F3F3F3', '#EEEEEE'],
  text: ['#000000', '#505050'],
  borders: ['#C4C4C4', '#D7D7D7', '#747474'],
  primary: '#242424',
  onAction: '#FFFFFF',
  accent: '#D8D8D8',
  onAccent: '#161616',
  interaction: ['#E2E2E2', '#D6D6D6', '#C7C7C7'],
  status: ['#235E3E', '#24578C', '#775416', '#9F3743'],
  ansi: [
    '#000000',
    '#A63841',
    '#2F844C',
    '#855D12',
    '#3674CB',
    '#874C8C',
    '#168281',
    '#646464',
    '#707070',
    '#8D2534',
    '#135F35',
    '#694B07',
    '#234F96',
    '#703474',
    '#0B6063',
    '#414141',
  ],
});

export const terminalDarkTheme = createTheme({
  id: 'terminal-dark',
  name: 'Terminal Dark',
  category: '터미널',
  colorScheme: 'dark',
  get description() {
    return tr('themes.monochrome.dark');
  },
  foundations: monoFoundations,
  surfaces: ['#1F1F1F', '#000000', '#141414', '#292929'],
  text: ['#FFFFFF', '#BDBDBD'],
  borders: ['#404040', '#303030', '#828282'],
  primary: '#E4E4E4',
  onAction: '#111111',
  accent: '#434343',
  onAccent: '#FFFFFF',
  interaction: ['#2A2A2A', '#363636', '#434343'],
  status: ['#81C998', '#8DB7EF', '#E2BC74', '#EB929A'],
  ansi: [
    '#000000',
    '#DF7883',
    '#77BF8D',
    '#DBB76B',
    '#78A6E6',
    '#BC94D0',
    '#77BCBB',
    '#C4C4C4',
    '#858585',
    '#FF9CA5',
    '#9CE5B3',
    '#F5D794',
    '#A6C9FF',
    '#DDB3EF',
    '#9BDFDE',
    '#FFFFFF',
  ],
});
