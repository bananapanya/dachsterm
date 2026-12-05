import { describe, expect, it } from 'vitest';
import { subagentDoing, subagentFacts, subagentSpan } from './drawSubagents';
import type { SubagentView } from './types';

const sub = (over: Partial<SubagentView>): SubagentView => ({
  id: 'a1',
  agentType: 'Explore',
  description: 'find it',
  model: 'claude-haiku-5-5',
  effort: 'medium',
  startedAt: 1_000,
  finished: false,
  depth: 1,
  activity: { kind: 'thinking' },
  tools: 3,
  errors: 0,
  contextUsed: 10_000,
  lastActivity: 5_000,
  ...over,
});

describe('subagent rows', () => {
  it('count a running subagent to now and a finished one to its last record', () => {
    expect(subagentSpan(sub({}), 61_000)).toBe(60);
    expect(subagentSpan(sub({ finished: true }), 61_000)).toBe(4);
    expect(subagentSpan(sub({ startedAt: null }), 61_000)).toBeNull();
  });

  it('tell the tool and its target, or thinking', () => {
    const tool = sub({ activity: { kind: 'tool', name: 'Grep', target: 'handler' } });
    expect(subagentDoing(tool).text).toBe('Grep handler');
    expect(subagentDoing(sub({})).text).toBe('');
  });

  it('tell the context and the time, leaving out what is not known yet', () => {
    expect(subagentFacts(sub({ contextUsed: 216_000 }), 61_000)).toBe('216.0k · 1m');
    expect(subagentFacts(sub({ contextUsed: 0 }), 61_000)).toBe('1m');
    expect(subagentFacts(sub({ startedAt: null }), 61_000)).toBe('10.0k');
  });
});
