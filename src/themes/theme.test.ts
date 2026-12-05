import { describe, it, expect } from 'vitest';
import { defaultTheme, getTheme, themes } from './registry';
import { cssVariables } from './adapters/css';
import { terminalFontFamily, terminalTheme } from './adapters/xterm';
import { chartTheme } from './adapters/chart';
import type { ThemeDefinition } from './contract';
function contrast(a: string, b: string) {
  const luminance = (hex: string) =>
    hex
      .match(/[a-f\d]{2}/gi)!
      .map((x) => parseInt(x, 16) / 255)
      .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
      .reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
// OKLab lightness on a 0-100 scale: equal steps look equal in light and dark themes alike.
function lightness(hex: string) {
  const [r, g, b] = hex
    .match(/[a-f\d]{2}/gi)!
    .map((x) => parseInt(x, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
}
describe('theme contract', () => {
  it('preserves the classic default and safely falls back for unknown persisted IDs', () => {
    expect(defaultTheme.id).toBe('pms-retro-light');
    expect(new Set(themes.map((theme) => theme.id)).size).toBe(themes.length);
    expect(themes).toHaveLength(16);
    expect(getTheme('removed')).toBe(defaultTheme);
    expect(getTheme(null)).toBe(defaultTheme);
    for (const theme of themes) {
      expect(getTheme(theme.id)).toBe(theme);
      expect(Object.keys(cssVariables(theme)).sort()).toEqual(
        Object.keys(cssVariables(defaultTheme)).sort(),
      );
      expect(terminalTheme(theme)).toEqual(theme.terminal);
    }
  });
  it('keeps theme fonts first and offers Powerline fonts only as a fallback', () => {
    const family = terminalFontFamily(defaultTheme);
    expect(family.startsWith(defaultTheme.foundations.font.mono)).toBe(true);
    expect(family).toContain('Nerd Font Mono');
  });
  it('derives every renderer from an unregistered replacement definition', () => {
    const alternative: ThemeDefinition = structuredClone(defaultTheme);
    alternative.id = 'test-only';
    alternative.color.surface.panel = '#123456';
    alternative.terminal.background = '#234567';
    alternative.chart.series = ['#345678', '#456789', '#567890', '#678901'];
    expect(cssVariables(alternative)['--color-surface-panel']).toBe('#123456');
    expect(terminalTheme(alternative).background).toBe('#234567');
    expect(chartTheme(alternative).series[0]).toBe('#345678');
    expect(themes.some((theme) => theme.id === alternative.id)).toBe(false);
  });
  // Content on panel, sidebar and tab strip on subtle, title and status bars on app: each step
  // recedes, so the regions read apart without hard lines (a lone panel colour looked like one sheet).
  it.each(themes)('$name steps its surfaces from content out to the frame', (theme) => {
    const { panel, subtle, app } = theme.color.surface;
    const inward = lightness(panel) - lightness(subtle);
    expect(inward, 'panel to subtle').toBeGreaterThanOrEqual(2);
    expect(inward, 'panel to subtle').toBeLessThanOrEqual(5);
    expect(lightness(subtle) - lightness(app), 'subtle to app').toBeGreaterThanOrEqual(2);
    expect(lightness(panel) - lightness(app), 'panel to app').toBeLessThanOrEqual(9);
  });
  it.each(themes)('$name meets text, focus and meaningful input-boundary contrast', (theme) => {
    const { color, terminal } = theme;
    for (const surface of Object.values(color.surface)) {
      for (const foreground of [
        color.text.primary,
        color.text.secondary,
        color.action.primary,
        ...Object.values(color.status),
      ])
        expect(contrast(foreground, surface), `${foreground} on ${surface}`).toBeGreaterThanOrEqual(
          4.5,
        );
      expect(contrast(color.focus.ring, surface)).toBeGreaterThanOrEqual(3);
      expect(contrast(color.border.input, surface)).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(color.text.onAction, color.action.primary)).toBeGreaterThanOrEqual(4.5);
    for (const fill of [color.status.error, color.status.warning])
      expect(contrast(color.text.onStatus, fill)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color.action.onAccent, color.action.accent)).toBeGreaterThanOrEqual(4.5);
    for (const background of [color.action.hover, color.action.active, color.action.selected]) {
      for (const ink of [color.text.primary, color.text.secondary, color.action.primary])
        expect(contrast(ink, background), `${ink} on ${background}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(color.text.disabled, color.action.disabled)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(terminal.foreground, terminal.background)).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(terminal.selectionForeground, terminal.selectionBackground),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrast(terminal.cursor, terminal.background)).toBeGreaterThanOrEqual(3);
    expect(contrast(terminal.cursorAccent, terminal.cursor)).toBeGreaterThanOrEqual(3);
    // htop uses ANSI black text on these colored header/selection backgrounds. In light themes
    // black is the theme's ink so prompt bands match it, and xterm's minimum contrast keeps that
    // text readable; tests/ui/terminal-contrast.spec.ts measures the painted result.
    if (theme.colorScheme === 'dark')
      for (const background of [terminal.green, terminal.blue, terminal.cyan])
        expect(
          contrast(terminal.black, background),
          `ANSI black on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
    if (theme.colorScheme === 'light') expect(terminal.black).toBe(color.text.primary);
    for (const key of [
      'black',
      'red',
      'green',
      'yellow',
      'blue',
      'magenta',
      'cyan',
      'white',
      'brightBlack',
      'brightRed',
      'brightGreen',
      'brightYellow',
      'brightBlue',
      'brightMagenta',
      'brightCyan',
      'brightWhite',
    ] as const) {
      // ANSI black must stay dark for black-on-color TUI headers in dark themes.
      if (key === 'black' && theme.colorScheme === 'dark') continue;
      expect(
        contrast(terminal[key], terminal.background),
        `${key} on terminal background`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
