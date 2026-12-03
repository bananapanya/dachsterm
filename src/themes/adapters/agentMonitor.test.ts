import { describe, expect, it } from 'vitest';
import { themes } from '../registry';
import { agentMonitorPalette, gradient } from './agentMonitor';

describe('agent monitor colors', () => {
  it('come from every theme, with distinct session colors', () => {
    for (const theme of themes) {
      const palette = agentMonitorPalette(theme);
      expect(palette.background, theme.id).toBe(theme.terminal.background);
      expect(palette.warning, theme.id).toBe(theme.color.status.warning);
      expect(new Set(palette.sessions.map((s) => s.accent)).size, theme.id).toBeGreaterThan(4);
      for (const s of palette.sessions)
        for (const c of s.stops) expect(c.every((v) => v >= 0 && v <= 255)).toBe(true);
    }
  });

  it('runs a gradient end to end', () => {
    const stops = [[0, 0, 0] as const, [100, 200, 50] as const];
    expect(gradient(stops, 0)).toEqual([0, 0, 0]);
    expect(gradient(stops, 1)).toEqual([100, 200, 50]);
    expect(gradient(stops, 0.5)).toEqual([50, 100, 25]);
  });
});
