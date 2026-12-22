import type { ITerminalOptions, ITheme, Terminal } from '@xterm/xterm';
import type { ThemeDefinition } from '../contract';
import { hasTransparentBackground } from '../appearance';
export function terminalTheme(
  theme: ThemeDefinition,
  transparent = hasTransparentBackground(),
): ITheme {
  // The pane paints the adjustable fill once, including its padding. An opaque xterm viewport
  // would cover it; two partially transparent layers would double the fill under the text.
  return {
    ...theme.terminal,
    background: transparent ? theme.terminal.background + '00' : theme.terminal.background,
  };
}

/**
 * Programs choose text and background independently, and a theme can only keep each ANSI color
 * readable on the terminal background. A shell prompt that puts the default text on ANSI black is
 * dark on black in a light theme, so xterm adjusts the text where a pair falls short.
 */
export function terminalColorOptions(theme: ThemeDefinition): ITerminalOptions {
  return { theme: terminalTheme(theme), allowTransparency: true, minimumContrastRatio: 4.5 };
}

/**
 * The theme's fonts have no Powerline arrows (U+E0B0), so WebKit leaves those cells blank. These
 * come after the theme's fonts so that only the glyphs those fonts lack are drawn from them.
 */
const powerlineFonts =
  "'MesloLGS NF', 'MesloLGS Nerd Font Mono', 'JetBrainsMono Nerd Font Mono', 'CaskaydiaCove Nerd Font Mono', 'Cascadia Code PL'";

export function terminalFontFamily(theme: ThemeDefinition): string {
  return `${theme.foundations.font.mono}, ${powerlineFonts}`;
}

/**
 * Sets the theme's typeface and has xterm measure a cell again. xterm measures only when the
 * family changes, so a bundled face that arrives later would keep its fallback's cell size.
 */
export function applyTerminalFont(terminal: Pick<Terminal, 'options'>, theme: ThemeDefinition) {
  const family = terminalFontFamily(theme);
  if (terminal.options.fontFamily === family) terminal.options.fontFamily = 'monospace';
  terminal.options.fontFamily = family;
}
