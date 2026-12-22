import { tr } from '../../lib/i18n';
import { pixelFoundations } from '../foundations';
import { createTheme } from './create';

// The five colors of a late-1970s toy robot, and of the keycap sets made after it. The blue, red,
// yellow and gray are its own; the white is taken down a little so a whole window of it is easy
// on the eyes. Blue is the ink of every outline and action and the band under the title bar.
// Red is the accent: the band over the status bar, the solid drop shadow under whatever floats
// and the terminal cursor. Yellow fills the header strips, and a deeper yellow marks what is
// selected so it shows on them. Gray is the quieter text. Text that is itself red, green or
// yellow is a darker shade, since the given colors are too light to read on white.
export const pixelTheme = createTheme({
  id: 'pixel',
  name: 'Pixel',
  category: '픽셀',
  colorScheme: 'light',
  get description() {
    return tr('themes.pixel.tricolor');
  },
  foundations: pixelFoundations,
  surfaces: ['#E8E6E2', '#F6F4F0', '#EFEDE9', '#FFF867'],
  text: ['#181928', '#5A5B6D'],
  borders: ['#2C52B3', '#9B9DAE', '#2C52B3'],
  primary: '#2C52B3',
  onAction: '#FCFCF9',
  accent: '#FB2F38',
  onAccent: '#060613',
  cursor: '#FB2F38',
  frame: ['#2C52B3', '#FB2F38'],
  interaction: ['#E0EAFE', '#C6DAFE', '#FBE34C'],
  status: ['#005E28', '#005182', '#6F4502', '#A20118'],
  ansi: [
    '#181928',
    '#BB021D',
    '#007835',
    '#876B01',
    '#2C52B3',
    '#94228F',
    '#016F82',
    '#5A5B6D',
    '#5D5F72',
    '#940015',
    '#005725',
    '#665002',
    '#15338A',
    '#6D0F69',
    '#00515F',
    '#181928',
  ],
});
