import { describe, expect, it } from 'vitest';
import type { LogLine } from './scene';
import { inTurnAt, kindOf, sampleAt, streamOf, type Call } from './stream';
import type { SessionView } from './types';

const line = (at: number, kind: LogLine['kind'], name: string | null = null): LogLine => ({
  at: at * 1000,
  number: 1,
  kind,
  name,
  text: null,
});

/** Only what the stream reads of a session. */
const session = (over: Partial<SessionView> = {}) =>
  ({ state: 'idle', activity: { kind: 'none' }, subagents: [], ...over }) as SessionView;

describe('the tool stream', () => {
  it('sorts tools into kinds by what they do', () => {
    expect(['Bash', 'Grep', 'MultiEdit', 'WebFetch', 'Task', 'mcp__x'].map(kindOf)).toEqual([
      'bash',
      'read',
      'edit',
      'web',
      'agent',
      'tool',
    ]);
  });

  it('runs each call to the next line, marks a failure and keeps the turn', () => {
    const { calls, marks, turns } = streamOf(
      [
        line(14, 'waiting'),
        line(10, 'tool', 'Read'),
        line(1, 'prompt'),
        line(2, 'tool', 'Bash'),
        line(5, 'toolError', 'Bash'),
        line(5.1, 'tool', 'Edit'),
        line(0, 'attach'),
      ],
      session(),
    );
    expect(calls.map((c) => [c.start, c.end, c.kind, c.failed])).toEqual([
      [2, 5, 'bash', true],
      [5.1, 10, 'edit', false],
      [10, 14, 'read', false],
    ]);
    expect(marks).toEqual([
      { at: 1, prompt: true },
      { at: 14, prompt: false },
    ]);
    expect(turns).toEqual([{ start: 1, end: 14 }]);
  });

  it('keeps the last call and the turn open while the session is in a tool', () => {
    const { calls, turns } = streamOf(
      [line(1, 'prompt'), line(2, 'tool', 'Bash')],
      session({ state: 'working', activity: { kind: 'tool', name: 'Bash', target: null } }),
    );
    expect(calls[0].end).toBeNull();
    expect(turns).toEqual([{ start: 1, end: null }]);
    expect(inTurnAt(turns, 500)).toBe(true);
    expect(inTurnAt(turns, 0.5)).toBe(false);
  });

  it('ends a lone call soon and a subagent when the session no longer runs it', () => {
    const { calls } = streamOf(
      [line(1, 'tool', 'Read'), line(3, 'subagentStart', 'Explore')],
      session(),
    );
    expect(calls.map((c) => [c.end, c.sub])).toEqual([
      [3, false],
      [5, true],
    ]);
  });

  it('rises at a call, settles after it ends, and keeps subagents on their own layer', () => {
    const call: Call = { start: 10, end: 12, kind: 'read', failed: false, sub: false, seed: 7 };
    expect(sampleAt([call], 9, 0).strength).toBe(0);
    expect(sampleAt([call], 10.15, 0).strength).toBeCloseTo(0.5);
    expect(sampleAt([call], 11, 0).strength).toBe(1);
    expect(sampleAt([call], 13.1, 0).strength).toBeCloseTo(Math.exp(-1), 5);
    expect(sampleAt([call], 30, 0).strength).toBe(0);
    for (let ts = 10; ts < 14; ts += 0.07) {
      const value = sampleAt([call, { ...call, seed: 9 }], ts, 0).value;
      expect(Math.abs(value)).toBeLessThanOrEqual(1);
    }
    const sub = sampleAt([{ ...call, sub: true }], 11, 0);
    expect([sub.strength, sub.subStrength]).toEqual([0, 1]);
  });
});
