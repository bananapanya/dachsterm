import { describe, it, expect } from 'vitest';
import { defaultTheme, getTheme, themeFor, themes } from './registry';
import { cssVariables } from './adapters/css';
import { terminalFontFamily, terminalTheme } from './adapters/xterm';
import type { ThemeDefinition } from './contract';
function linearRgb(hex: string) {
  return hex
    .match(/[a-f\d]{2}/gi)!
    .map((x) => parseInt(x, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
}
function contrast(a: string, b: string) {
  const luminance = (hex: string) =>
    linearRgb(hex).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
function oklab(hex: string) {
  const [r, g, b] = linearRgb(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    lightness: 100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    a: 100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
    b: 100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s),
  };
}
describe('theme contract', () => {
  it('preserves the classic default and safely falls back for unknown persisted IDs', () => {
    expect(defaultTheme.id).toBe('pms-retro-light');
    expect(new Set(themes.map((theme) => theme.id)).size).toBe(themes.length);
    expect(themes).toHaveLength(26);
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
  it.each([
    ['pms-retro-light', '#FFFCF5'],
    ['github-light', '#FFFFFF'],
    ['github-dark', '#0D1117'],
    ['solarized-light', '#FDF6E3'],
    ['solarized-dark', '#002B36'],
    ['dracula', '#282A36'],
    ['nord', '#2E3440'],
    ['catppuccin-mocha', '#1E1E2E'],
    ['gruvbox-light', '#FBF1C7'],
    ['gruvbox-dark', '#282828'],
  ])('%s uses its reference background for content', (id, base) => {
    expect(getTheme(id).color.surface.panel).toBe(base);
  });
  it('derives every renderer from an unregistered replacement definition', () => {
    const alternative: ThemeDefinition = structuredClone(defaultTheme);
    alternative.id = 'test-only';
    alternative.color.surface.panel = '#123456';
    alternative.terminal.background = '#234567';
    alternative.chart.series = ['#345678', '#456789', '#567890', '#678901'];
    const variables = cssVariables(alternative);
    expect(variables['--color-surface-panel']).toBe('#123456');
    expect(terminalTheme(alternative).background).toBe('#234567');
    for (const [index, color] of alternative.chart.series.entries()) {
      expect(variables[`--chart-series-${index}`]).toBe(color);
    }
    expect(themes.some((theme) => theme.id === alternative.id)).toBe(false);
  });
  it.each([
    ['terminal-light', '#FFFFFF', '#000000'],
    ['terminal-dark', '#000000', '#FFFFFF'],
  ])('%s pairs pure black and white with neutral gray surfaces', (id, background, foreground) => {
    const theme = getTheme(id);
    expect(theme.terminal).toMatchObject({ background, foreground });
    for (const surface of Object.values(theme.color.surface)) {
      const [r, g, b] = linearRgb(surface);
      expect([r, g]).toEqual([g, b]);
    }
    expect(theme.foundations.font.ui).toBe(theme.foundations.font.mono);
  });
  it('draws the pixel theme on the 12px grid of its bitmap faces with square corners', () => {
    const pixel = themes.filter((theme) => theme.category === '픽셀');
    expect(pixel.map((theme) => theme.id)).toEqual(['pixel']);
    for (const { foundations } of pixel) {
      const { font, radius, borderWidth, shadow } = foundations;
      expect(font.ui.startsWith('Galmuri11, ')).toBe(true);
      expect(font.mono.startsWith('GalmuriMono11, ')).toBe(true);
      // The system fonts stay in the list for the glyphs the bitmap faces lack.
      expect(font.ui).toContain(defaultTheme.foundations.font.ui);
      expect(font.mono).toContain(defaultTheme.foundations.font.mono);
      // Sizes for reading are whole multiples of the grid at 2x, and none is between weights.
      for (const size of ['caption', 'small', 'body', 'heading', 'large', 'display'] as const)
        expect(Number.parseFloat(font[size]) % 6, size).toBe(0);
      for (const weight of [font.weightNormal, font.weightMedium, font.weightSemibold])
        expect(['400', '700']).toContain(weight);
      expect(new Set(Object.values(radius))).toEqual(new Set(['0px']));
      expect(borderWidth.default).toBe('2px');
      expect(borderWidth.frameTop).toBe('6px');
      expect(borderWidth.frameBottom).toBe('2px');
      expect(shadow.popup).toMatch(/^\d+px \d+px 0 /);
    }
    // The five colors of the toy in its proportions. White and gray are the base. Blue is the
    // bold one: every outline and the thick band over the content. Red and yellow only mark
    // edges: the thin line under the content, the cursor and what is selected.
    for (const { color, terminal } of pixel) {
      expect(color.action.primary).toBe('#2C52B3');
      expect(color.border.default).toBe('#2C52B3');
      expect(color.border.input).toBe('#2C52B3');
      expect(color.border.frameTop).toBe('#2C52B3');
      expect(color.action.accent).toBe('#FB2F38');
      expect(color.border.frameBottom).toBe('#FB2F38');
      expect(terminal.cursor).toBe('#FB2F38');
      expect(color.action.selected).toBe('#FFF867');
      expect(color.text.secondary).toBe('#5A5B6D');
      // No surface is a color: white that is neither the brightest white nor ivory, then grays.
      for (const surface of Object.values(color.surface)) {
        const paper = oklab(surface);
        expect(Math.hypot(paper.a, paper.b), surface).toBeLessThan(1);
        expect(paper.lightness, surface).toBeGreaterThan(88);
        expect(paper.lightness, surface).toBeLessThan(98);
      }
    }
    // Every other theme keeps the shared shape, so a pixel theme changes no other theme.
    for (const theme of themes.filter((theme) => theme.category !== '픽셀')) {
      const { borderWidth } = theme.foundations;
      expect(borderWidth.frameTop).toBe(borderWidth.default);
      expect(borderWidth.frameBottom).toBe(borderWidth.default);
      expect(theme.color.border.frameTop).toBe(theme.color.border.default);
      expect(theme.color.border.frameBottom).toBe(theme.color.border.default);
    }
    expect(getTheme('retro-light').foundations).toBe(defaultTheme.foundations);
  });
  it('pairs a theme with its family for the other system appearance', () => {
    for (const [from, scheme, to] of [
      ['retro-blue-dark', 'light', 'retro-blue-light'],
      ['github-dark', 'light', 'github-light'],
      ['terminal-light', 'dark', 'terminal-dark'],
      ['nord', 'dark', 'nord'],
      // No sibling: another theme of the same category.
      ['terminal-green', 'light', 'terminal-light'],
      // Neither: the standard theme of that appearance.
      ['pms-retro-light', 'dark', 'github-dark'],
      ['dracula', 'light', 'pms-retro-light'],
      ['studio-blue', 'dark', 'github-dark'],
      ['pixel', 'dark', 'github-dark'],
    ] as const)
      expect(themeFor(scheme, getTheme(from)).id, from).toBe(to);
    for (const theme of themes)
      for (const scheme of ['light', 'dark'] as const)
        expect(themeFor(scheme, theme).colorScheme).toBe(scheme);
  });
  it.each(themes)('$name steps its surfaces from content out to the frame', (theme) => {
    const { panel, subtle, app } = theme.color.surface;
    expect(theme.terminal.background).toBe(panel);
    const [content, sidebar, frame] = [panel, subtle, app].map(oklab);
    // Black is already the floor. Lift the sidebar to charcoal, then use the usual
    // small step for the title and status bars.
    const pureBlack = content.lightness === 0;
    if (pureBlack) {
      expect(sidebar.lightness).toBeGreaterThanOrEqual(15);
      expect(sidebar.lightness).toBeLessThanOrEqual(20);
    } else {
      expect(content.lightness - sidebar.lightness).toBeGreaterThanOrEqual(2);
      expect(content.lightness - sidebar.lightness).toBeLessThanOrEqual(5);
      expect(content.lightness - frame.lightness).toBeLessThanOrEqual(9);
    }
    const outerStep = pureBlack
      ? frame.lightness - sidebar.lightness
      : sidebar.lightness - frame.lightness;
    expect(outerStep).toBeGreaterThanOrEqual(2);
    expect(outerStep).toBeLessThanOrEqual(5);
    // Gray paper has no meaningful hue. Where the base is tinted, keep that tint in
    // both surrounding bands (Mocha's official Mantle and Crust deliberately soften it).
    const chroma = Math.hypot(content.a, content.b);
    if (chroma >= 1) {
      for (const band of [sidebar, frame]) {
        const tint = (content.a * band.a + content.b * band.b) / chroma;
        expect(tint, 'base tint in surrounding band').toBeGreaterThan(chroma / 2);
      }
    }
  });
  it.each(themes)('$name distinguishes hover from the sidebar, press and selection', (theme) => {
    const { action, surface } = theme.color;
    const hover = oklab(action.hover);
    for (const background of [surface.subtle, action.active, action.selected]) {
      const other = oklab(background);
      expect(
        Math.hypot(hover.lightness - other.lightness, hover.a - other.a, hover.b - other.b),
      ).toBeGreaterThanOrEqual(2);
    }
  });
  it('carries each Studio finish through the sidebar and frame', () => {
    for (const theme of themes.filter((theme) => theme.category === 'Studio')) {
      const { surface, action } = theme.color;
      const tones = [surface.panel, surface.subtle, surface.app].map(oklab);
      const finish = oklab(action.accent);
      const chroma = Math.hypot(finish.a, finish.b);
      if (chroma < 1) {
        for (const tone of tones) expect(Math.hypot(tone.a, tone.b), theme.name).toBeLessThan(1);
      } else {
        // Measure the part of each tint in the direction of its finish. Darkening with gray
        // or adding saturation in an unrelated hue should not count as a stronger finish.
        const tint = tones.map((tone) => (tone.a * finish.a + tone.b * finish.b) / chroma);
        expect(tint[1] - tint[0], theme.name).toBeGreaterThan(0.7);
        expect(tint[2] - tint[1], theme.name).toBeGreaterThan(0.7);
      }
    }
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
