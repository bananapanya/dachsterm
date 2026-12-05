import { describe, expect, it } from 'vitest';
import { limitEvents, type LimitEvent, type LimitMemory, type LimitSource } from './limitAlerts';
import type { LimitWindow } from './types';

const claude: LimitSource = { program: 'claude', machine: '' };
const codex: LimitSource = { program: 'codex', machine: '' };
const reset = 5_000_000;
const at = (usedPercentage: number, resetsAt: number | null = reset): LimitWindow => ({
  usedPercentage,
  resetsAt,
});

/** Feeds readings in order and gives every event's kind. */
function run(readings: [LimitWindow | null, number][], source = claude, start?: LimitMemory) {
  let memory: LimitMemory = start ?? new Map();
  const kinds: LimitEvent['kind'][] = [];
  for (const [window, now] of readings) {
    const next = limitEvents(memory, source, window, now);
    memory = next.memory;
    kinds.push(...next.events.map((e) => e.kind));
  }
  return { kinds, memory };
}

describe('usage limit events', () => {
  it('tells crossing 90% and reaching the limit once each', () => {
    const { kinds } = run([
      [at(50), 1],
      [at(89.9), 2],
      [at(90), 3],
      [at(95), 4],
      [at(99), 5],
      [at(100), 6],
      [at(100), 7],
    ]);
    expect(kinds).toEqual(['high', 'reached']);
  });

  it('gives the numbers of the crossing', () => {
    const memory = limitEvents(new Map(), claude, at(80), 1).memory;
    const next = limitEvents(memory, claude, at(93.5), 2);
    expect(next.events).toEqual([{ kind: 'high', source: claude, percent: 93.5, resetsAt: reset }]);
  });

  it('tells only the limit when a reading jumps past both thresholds', () => {
    expect(
      run([
        [at(70), 1],
        [at(100), 2],
      ]).kinds,
    ).toEqual(['reached']);
  });

  it('takes the first reading as it stands, with nothing crossed', () => {
    expect(
      run([
        [at(96), 1],
        [at(97), 2],
      ]).kinds,
    ).toEqual([]);
    expect(run([[at(100), 1]]).kinds).toEqual([]);
  });

  it('is no event when there are no numbers', () => {
    const { kinds, memory } = run([
      [null, 1],
      [null, 2],
    ]);
    expect(kinds).toEqual([]);
    expect(memory.size).toBe(0);
    expect(
      run([
        [at(80), 1],
        [null, 2],
        [at(80), 3],
      ]).kinds,
    ).toEqual([]);
    // A gap in the numbers is not a reset: the same window crossing again is not told again.
    expect(
      run([
        [at(80), 1],
        [at(91), 2],
        [null, 3],
        [at(92), 4],
      ]).kinds,
    ).toEqual(['high']);
  });

  it('tells the reset after the limit when its time passes, with or without numbers', () => {
    expect(
      run([
        [at(80), 1],
        [at(100), 2],
        [null, reset],
      ]).kinds,
    ).toEqual(['reached', 'reset']);
    expect(
      run([
        [at(100), 1],
        [null, reset - 1],
        [null, reset],
        [null, reset + 1],
      ]).kinds,
    ).toEqual(['reset']);
  });

  it('tells a reset when a new window starts, and crossings again after it', () => {
    const next = reset + 5 * 3_600_000;
    const { kinds } = run([
      [at(80), 1],
      [at(100), 2],
      [at(3, next), 3],
      [at(91, next), 4],
      [at(100, next), 5],
    ]);
    expect(kinds).toEqual(['reached', 'reset', 'high', 'reached']);
  });

  it('crosses 90% again after a reset that followed only 90%, with no reset told', () => {
    const next = reset + 5 * 3_600_000;
    expect(
      run([
        [at(80), 1],
        [at(92), 2],
        [at(10, next), reset + 1],
        [at(95, next), reset + 2],
      ]).kinds,
    ).toEqual(['high', 'high']);
  });

  it('ignores a lower reading of the same window, such as an older copy', () => {
    expect(
      run([
        [at(80), 1],
        [at(100), 2],
        [at(60), 3],
        [at(100), 4],
      ]).kinds,
    ).toEqual(['reached']);
  });

  it('takes a lower reading as a reset when the reset time is unknown', () => {
    expect(
      run([
        [at(80, null), 1],
        [at(100, null), 2],
        [at(5, null), 3],
      ]).kinds,
    ).toEqual(['reached', 'reset']);
  });

  it('keeps each source apart', () => {
    const { memory } = run([
      [at(80), 1],
      [at(100), 2],
    ]);
    const other = run([[at(95), 3]], codex, memory);
    expect(other.kinds).toEqual([]);
    expect(other.memory.size).toBe(2);
    const events = limitEvents(other.memory, codex, at(100), 4).events;
    expect(events).toEqual([{ kind: 'reached', source: codex, percent: 100, resetsAt: reset }]);
  });

  it('keeps the same memory when nothing changed', () => {
    const memory = limitEvents(new Map(), claude, at(40), 1).memory;
    expect(limitEvents(memory, claude, at(41), 2).memory).toBe(memory);
  });
});
