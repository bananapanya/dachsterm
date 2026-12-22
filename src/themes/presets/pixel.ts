import { tr } from '../../lib/i18n';
import { pixelFoundations } from '../foundations';
import { createTheme } from './create';

// The colors of a late-1970s toy robot, and of the keycap sets made after it: a white that is
// not bright, with cobalt blue, red and yellow. Blue is the ink of every outline and of the
// actions and the band under the title bar, yellow marks what is selected, and red is the
// accent: the band over the status bar, the solid drop shadow under whatever floats, and the
// terminal cursor.
export const pixelTheme = createTheme({
  id: 'pixel',
  name: 'Pixel',
  category: '픽셀',
  colorScheme: 'light',
  get description() {
    return tr('themes.pixel.tricolor');
  },
  foundations: pixelFoundations,
  surfaces: ['#DBD9D3', '#F5F3EF', '#E8E7E2', '#E2E1DB'],
  text: ['#161F32', '#3D485E'],
  borders: ['#033FB2', '#879FCB', '#033FB2'],
  primary: '#033FB2',
  onAction: '#FCFCF9',
  accent: '#D00016',
  onAccent: '#FCFCF9',
  cursor: '#D00016',
  frame: ['#033FB2', '#D00016'],
  interaction: ['#CCE2FE', '#B3D4FE', '#F9D32D'],
  status: ['#005E28', '#00537C', '#744700', '#AD0010'],
  ansi: [
    '#161F32',
    '#C60014',
    '#007835',
    '#8C6802',
    '#0647C1',
    '#94228F',
    '#016F82',
    '#555B66',
    '#586072',
    '#95000C',
    '#005725',
    '#694E03',
    '#003094',
    '#6D0F69',
    '#00515F',
    '#161F32',
  ],
});
