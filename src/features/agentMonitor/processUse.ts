import type { SessionView } from './types';

/** A minute of polls two seconds apart. */
const POINTS = 30;
const BARS = '▁▂▃▄▅▆▇█';

/** Each running session's recent CPU, oldest first; a session that ends is dropped. */
export class UseTrend {
  private cpu = new Map<string, (number | null)[]>();

  add(sessions: readonly SessionView[]) {
    const next = new Map<string, (number | null)[]>();
    for (const s of sessions) {
      const list = [...(this.cpu.get(s.key) ?? []), s.resources?.cpu ?? null];
      next.set(s.key, list.slice(-POINTS));
    }
    this.cpu = next;
  }

  of(key: string): readonly (number | null)[] {
    return this.cpu.get(key) ?? [];
  }
}

/**
 * The last `cells` values as block characters, scaled to their peak but never above `floor`
 * percent per bar, so an idle session stays flat. An unknown value is a space.
 */
export function blocks(values: readonly (number | null)[], cells: number, floor = 5) {
  const shown = values.slice(-cells);
  const top = Math.max(floor, ...shown.map((v) => v ?? 0));
  return shown
    .map((v) =>
      v === null ? ' ' : BARS[Math.min(BARS.length - 1, Math.round((v / top) * (BARS.length - 1)))],
    )
    .join('')
    .padStart(cells, ' ');
}

/** `3.2%`, `45%`; `-` before a second reading. */
export const formatPercent = (n: number | null) =>
  n === null ? '-' : n >= 10 ? `${Math.round(n)}%` : `${n.toFixed(1)}%`;

/** `980K`, `412M`, `1.2G`: memory in four cells. */
export function formatMemory(bytes: number) {
  const units = ['K', 'M', 'G', 'T'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}${units[unit]}`;
}
