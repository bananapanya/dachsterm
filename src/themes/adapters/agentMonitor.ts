import type { ThemeDefinition } from '../contract';

/** A color as red, green and blue from 0 to 255, for mixing per dot. */
export type Rgb = readonly [number, number, number];

export type SessionColors = {
  /** Bottom (near the background) to surface (near the text color). */
  stops: Rgb[];
  /** The session's number and labels. */
  accent: string;
};

/**
 * The agent monitor's colors. Every one comes from the theme's terminal colors, border and status
 * colors, so the monitor looks like that theme's terminal. Only the character keeps the mascot's
 * own color in every theme.
 */
export type MonitorPalette = {
  background: string;
  line: string;
  title: string;
  text: string;
  dim: string;
  faint: string;
  selection: string;
  warning: string;
  error: string;
  yellow: string;
  cyan: string;
  magenta: string;
  green: string;
  blue: string;
  glass: string;
  glassSelected: string;
  foreground: Rgb;
  warningRgb: Rgb;
  sessions: SessionColors[];
  character: string;
  /** A darker shade of the character, for a puppy's ears. */
  characterShade: string;
  /** The pink of a rabbit's nose and a puppy's tongue. */
  blush: string;
  /** The character's eyes: the darker of the terminal's text and background, as on its start screen. */
  eye: string;
  subagent: string;
};

const character: Rgb = [217, 119, 87];
const subagent: Rgb = [233, 168, 136];
const blush: Rgb = [238, 136, 158];

export const toRgb = (color: string): Rgb => {
  const n = parseInt(color.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a: Rgb, b: Rgb, f: number): Rgb => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
  a[2] + (b[2] - a[2]) * f,
];
/** A canvas fill style for `c` at opacity `a`. */
export const paint = (c: Rgb, a: number) =>
  `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
/** The color at `t` (0 to 1) along `stops`. */
export function gradient(stops: readonly Rgb[], t: number): Rgb {
  const at = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(at));
  return mix(stops[i], stops[i + 1], at - i);
}

export function agentMonitorPalette(theme: ThemeDefinition): MonitorPalette {
  const t = theme.terminal;
  const bg = toRgb(t.background);
  const fg = toRgb(t.foreground);
  const toward = (a: string, f: number) => hex(mix(toRgb(a), bg, f));
  const light = theme.colorScheme === 'light';
  const pairs: [string, string][] = [
    [t.magenta, t.brightMagenta],
    [t.cyan, t.brightCyan],
    [t.blue, t.brightBlue],
    [t.green, t.brightGreen],
    [t.red, t.brightRed],
    [t.brightBlue, t.brightCyan],
    [t.yellow, t.brightYellow],
  ];
  // Light themes darken toward the surface, so their bottom starts further from the background.
  const low = light ? 0.45 : 0.22;
  const sessions = pairs.map(([base, bright]) => {
    const b = toRgb(base);
    const br = toRgb(bright);
    const step = (f: number) => mix(bg, b, low + (1 - low) * f);
    return {
      stops: [
        step(0),
        step(0.25),
        step(0.5),
        step(0.75),
        b,
        mix(b, br, 0.6),
        mix(br, fg, 0.35),
        mix(br, fg, 0.7),
      ],
      accent: light ? base : bright,
    };
  });
  return {
    background: t.background,
    line: theme.color.border.default,
    title: t.foreground,
    text: toward(t.foreground, 0.12),
    dim: t.brightBlack,
    faint: toward(t.foreground, 0.85),
    selection: toward(t.foreground, 0.9),
    warning: theme.color.status.warning,
    error: theme.color.status.error,
    yellow: t.yellow,
    cyan: t.cyan,
    magenta: t.magenta,
    green: t.green,
    blue: t.blue,
    glass: toward(t.foreground, 0.55),
    glassSelected: t.foreground,
    foreground: fg,
    warningRgb: toRgb(theme.color.status.warning),
    sessions,
    character: hex(character),
    characterShade: hex(mix(character, [0, 0, 0], 0.35)),
    blush: hex(blush),
    eye: light ? t.foreground : t.background,
    subagent: hex(subagent),
  };
}
