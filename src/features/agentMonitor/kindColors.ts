import { toRgb, type MonitorPalette, type Rgb } from '../../themes/adapters/agentMonitor';
import type { Kind } from './stream';

/** Each kind of tool call in its color, as the timeline's legend shows them, and failures. */
export function kindColors(p: MonitorPalette): Record<Kind | 'error', string> {
  return {
    bash: p.yellow,
    read: p.blue,
    edit: p.green,
    web: p.cyan,
    agent: p.magenta,
    tool: p.dim,
    error: p.error,
  };
}

/** The same colors to mix. */
export function kindRgb(p: MonitorPalette): Record<Kind | 'error', Rgb> {
  const colors = kindColors(p);
  return Object.fromEntries(Object.entries(colors).map(([k, c]) => [k, toRgb(c)])) as Record<
    Kind | 'error',
    Rgb
  >;
}
