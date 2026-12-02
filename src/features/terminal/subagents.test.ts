import { describe, expect, it } from 'vitest';
import { ProgramStatus } from './programStatus';
import {
  maxSubagents,
  runningSubagents,
  subagentLines,
  subagentSignal,
  TerminalSubagents,
} from './subagents';

describe('terminal subagents (AC.8)', () => {
  it('reads a report and refuses what the ID rule does not allow', () => {
    expect(subagentSignal('DachsTerm;agent;start;agent-abc123;Explore')).toEqual({
      action: 'start',
      id: 'agent-abc123',
      type: 'Explore',
    });
    expect(subagentSignal('DachsTerm;agent;stop;a1;my-plugin/reviewer')?.type).toBe(
      'my-plugin/reviewer',
    );
    expect(subagentSignal('DachsTerm;agent;stop;a1;')?.type).toBe('');
    for (const bad of [
      'DachsTerm;agent;start;;Explore',
      'DachsTerm;agent;start;a b;Explore',
      'DachsTerm;agent;start;a1;Ex<plore>',
      'DachsTerm;agent;start;a1;my-plugin:reviewer',
      `DachsTerm;agent;start;${'x'.repeat(33)};Explore`,
      'DachsTerm;agent;pause;a1;Explore',
      'DachsTerm;agent;start;a1;Explore;more',
    ])
      expect(subagentSignal(bad), bad).toBeNull();
  });

  it('follows each subagent from start to stop and times it', () => {
    const subagents = new TerminalSubagents();
    subagents.signal({ action: 'start', id: 'a', type: 'Explore' }, 1000);
    subagents.signal({ action: 'start', id: 'b', type: 'Plan' }, 2000);
    subagents.signal({ action: 'stop', id: 'a', type: 'Explore' }, 66_000);
    // A stop for one never seen, or seen stopping, changes nothing.
    const before = subagents.snapshot();
    subagents.signal({ action: 'stop', id: 'zz', type: '' }, 70_000);
    subagents.signal({ action: 'stop', id: 'a', type: '' }, 70_000);
    expect(subagents.snapshot()).toBe(before);
    expect(runningSubagents(subagents.snapshot())).toBe(1);
    expect(subagentLines(subagents.snapshot(), 12_000)).toEqual([
      'Plan · 실행 중 · 10초',
      'Explore · 끝남 · 1분 5초',
    ]);
  });

  it('keeps at most 64 per tab, letting finished ones go first', () => {
    const subagents = new TerminalSubagents();
    subagents.signal({ action: 'start', id: 'old', type: 'Explore' }, 0);
    subagents.signal({ action: 'start', id: 'done', type: 'Explore' }, 0);
    subagents.signal({ action: 'stop', id: 'done', type: 'Explore' }, 0);
    for (let i = 0; i < maxSubagents; i++)
      subagents.signal({ action: 'start', id: `n${i}`, type: 'Explore' }, 0);
    const ids = subagents.snapshot().map((a) => a.id);
    expect(ids).toHaveLength(maxSubagents);
    expect(ids).not.toContain('done');
    expect(ids).not.toContain('old');
  });

  it('ends with the program, at the next prompt or a reset', () => {
    const status = new ProgramStatus();
    status.subagents.signal({ action: 'start', id: 'a', type: 'Explore' });
    status.programEnded();
    expect(status.subagents.snapshot()).toEqual([]);
    status.subagents.signal({ action: 'start', id: 'a', type: 'Explore' });
    status.reset();
    expect(status.subagents.snapshot()).toEqual([]);
  });
});
