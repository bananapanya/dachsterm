import { tr } from '../../lib/i18n';
import { pixelFoundations } from '../foundations';
import { createTheme } from './create';

// The five colors of a late-1970s toy robot, and of the keycap sets made after it, in its own
// proportions. White and gray are the base: the white is taken down a little so a whole window
// of it is easy on the eyes. Blue is the one bold color: every outline and action, and the thick
// band under the title bar. Red and yellow only mark edges. Red is the thin line over the status
// bar, the solid drop shadow under whatever floats and the terminal cursor. Yellow is what is
// selected. Text that is itself red, green or yellow is a darker shade, since the given colors
// are too light to read on white.
export const pixelTheme = createTheme({
  id: 'pixel',
  name: 'Pixel',
  category: '픽셀',
  colorScheme: 'light',
  get description() {
    return tr('themes.pixel.tricolor');
  },
  foundations: pixelFoundations,
  surfaces: ['#DBDCE2', '#F5F4F1', '#E8E8EE', '#DEDFE5'],
  text: ['#181928', '#5A5B6D'],
  borders: ['#2C52B3', '#9B9DAE', '#2C52B3'],
  primary: '#2C52B3',
  onAction: '#FCFCF9',
  accent: '#FB2F38',
  onAccent: '#060613',
  cursor: '#FB2F38',
  frame: ['#2C52B3', '#FB2F38'],
  interaction: ['#D6E3FE', '#C6DAFE', '#FFF867'],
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
