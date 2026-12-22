import type { Foundations, ThemeDefinition } from '../contract';
import { foundations } from '../foundations';

type Palette = Pick<ThemeDefinition, 'id' | 'name' | 'description' | 'category' | 'colorScheme'> & {
  // app, panel, subtle, header; text, secondary
  surfaces: readonly [string, string, string, string];
  text: readonly [string, string];
  borders: readonly [outline: string, subtle: string, input: string];
  primary: string;
  onAction: string;
  accent: string;
  onAccent: string;
  // hover, active, selected
  interaction: readonly [string, string, string];
  // success, info, warning, error
  status: readonly [string, string, string, string];
  // ANSI order: black, red, green, yellow, blue, magenta, cyan, white, then bright variants.
  ansi: readonly [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  /** The lines under the title bar and over the status bar. The outline when left out. */
  frame?: readonly [top: string, bottom: string];
  /** The terminal cursor, with `onAccent` inside it. The action color when left out. */
  cursor?: string;
  /** Shape and type of the chrome. The shared defaults when left out. */
  foundations?: Foundations;
};

/** Only theme definitions contain palette values; every renderer shares this contract. */
export function createTheme(p: Palette): ThemeDefinition {
  const [app, panel, subtle, header] = p.surfaces;
  const [primary, secondary] = p.text;
  const [success, info, warning, error] = p.status;
  const [
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack,
    brightRed,
    brightGreen,
    brightYellow,
    brightBlue,
    brightMagenta,
    brightCyan,
    brightWhite,
  ] = p.ansi;
  return {
    id: p.id,
    name: p.name,
    get description() {
      return p.description;
    },
    category: p.category,
    colorScheme: p.colorScheme,
    foundations: p.foundations ?? foundations,
    color: {
      surface: { app, panel, subtle, header },
      text: { primary, secondary, onAction: p.onAction, onStatus: panel, disabled: secondary },
      border: {
        default: p.borders[0],
        subtle: p.borders[1],
        input: p.borders[2],
        frameTop: p.frame?.[0] ?? p.borders[0],
        frameBottom: p.frame?.[1] ?? p.borders[0],
      },
      action: {
        primary: p.primary,
        default: panel,
        hover: p.interaction[0],
        active: p.interaction[1],
        selected: p.interaction[2],
        disabled: subtle,
        focus: p.primary,
        accent: p.accent,
        onAccent: p.onAccent,
      },
      status: { success, info, warning, error },
      focus: { ring: p.primary },
      overlay: { backdrop: p.colorScheme === 'dark' ? '#00000080' : '#18203030' },
      document: { paper: '#FFFFFF', ink: '#1F2328' },
    },
    terminal: {
      background: panel,
      foreground: primary,
      cursor: p.cursor ?? p.primary,
      cursorAccent: p.cursor ? p.onAccent : p.onAction,
      selectionBackground: p.interaction[2],
      selectionForeground: primary,
      black,
      red,
      green,
      yellow,
      blue,
      magenta,
      cyan,
      white,
      brightBlack,
      brightRed,
      brightGreen,
      brightYellow,
      brightBlue,
      brightMagenta,
      brightCyan,
      brightWhite,
    },
    chart: {
      series: [p.primary, success, magenta, warning],
      axis: secondary,
      grid: p.borders[0],
      tooltip: panel,
      tooltipText: primary,
    },
  };
}
