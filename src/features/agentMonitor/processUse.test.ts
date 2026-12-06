import { describe, expect, it } from 'vitest';
import { UseTrend, blocks, formatMemory, formatPercent } from './processUse';
import type { SessionView } from './types';

const session = (key: string, cpu: number | null) =>
  ({ key, resources: { cpu, memory: 1, processes: 1 } }) as SessionView;

describe('agent session process use', () => {
  it('keeps each running session its own recent CPU and drops ended ones', () => {
    const trend = new UseTrend();
    trend.add([session('a', null), session('b', 1)]);
    trend.add([session('a', 4)]);
    expect(trend.of('a')).toEqual([null, 4]);
    expect(trend.of('b')).toEqual([]);
  });

  it('draws blocks scaled to the peak, flat while idle', () => {
    expect(blocks([0, 50, 100], 3)).toBe('▁▅█');
    expect(blocks([0.1, 0.2], 4)).toBe('  ▁▁');
    expect(blocks([null, 2], 2)).toBe(' ▄');
  });

  it('formats percent and memory to a few cells', () => {
    expect(formatPercent(null)).toBe('-');
    expect(formatPercent(3.24)).toBe('3.2%');
    expect(formatPercent(45.6)).toBe('46%');
    expect(formatMemory(500 * 1024)).toBe('500K');
    expect(formatMemory(412 * 1024 ** 2)).toBe('412M');
    expect(formatMemory(1.2 * 1024 ** 3)).toBe('1.2G');
  });
});
