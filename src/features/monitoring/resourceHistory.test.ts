import { describe, expect, it } from 'vitest';
import { HISTORY_POINTS, emptyHistory, peak, record } from './resourceHistory';
import type { AppResourceReport, Share } from './resourceUsage';

const share = (cpu: number | null, memory = 10): Share => ({
  cpu,
  memory,
  processes: 1,
  gpu: null,
  gpuMemory: null,
});
const report = (cpu: number | null, tabs: string[]): AppResourceReport => ({
  at: 0,
  total: share(cpu),
  parts: { app: share(cpu), webview: share(0), shells: share(0), other: share(0) },
  network: { received: 0, sent: 0, receivedRate: null, sentRate: null },
  tabs: tabs.map((id) => ({ id, name: id, kind: 'local', usage: share(cpu), network: null })),
});

describe('app resource history', () => {
  it('keeps two minutes of readings, oldest first', () => {
    let history = emptyHistory();
    for (let i = 0; i < HISTORY_POINTS + 5; i++) history = record(history, report(i, []));
    expect(history.total.cpu).toHaveLength(HISTORY_POINTS);
    expect(history.total.cpu[0]).toBe(5);
    expect(history.total.cpu.at(-1)).toBe(HISTORY_POINTS + 4);
  });

  it('follows each tab and forgets closed ones', () => {
    let history = record(emptyHistory(), report(null, ['a', 'b']));
    history = record(history, report(2, ['a']));
    expect(history.tabs.a.cpu).toEqual([null, 2]);
    expect(history.tabs.b).toBeUndefined();
    expect(history.total.received).toEqual([null, null]);
  });

  it('finds the peak among known values', () => {
    expect(peak([null, 3, 1])).toBe(3);
    expect(peak([null])).toBeNull();
  });
});
