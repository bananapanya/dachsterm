import { describe, expect, it } from 'vitest';
import { poseOf, Scene } from './scene';
import { clashesOf, glaresOf } from './spark';
import type { SessionView, Snapshot } from './types';

const session = (over: Partial<SessionView> = {}): SessionView => ({
  key: 'local/s-1',
  machine: 'local',
  program: 'claude',
  sessionId: 's-1',
  pid: 7,
  name: 'proj',
  title: null,
  cwd: '/w/proj',
  entrypoint: 'cli',
  version: '2.1.0',
  state: 'working',
  waitingFor: null,
  stateSince: 0,
  startedAt: 0,
  activity: { kind: 'thinking' },
  model: 'claude-opus-5-5',
  effort: null,
  context: { used: 100_000, window: 200_000, windowKnown: false, percent: 50 },
  tokens: { input: 10, output: 20, cacheRead: 30, cacheCreation: 40 },
  partial: false,
  costUsd: null,
  tools: 0,
  errors: 0,
  compactions: 0,
  lastPrompt: null,
  gitBranch: null,
  lastActivity: 0,
  subagents: [],
  events: [],
  warnings: [],
  messages: [],
  resources: null,
  ...over,
});

const snapshot = (sessions: SessionView[], at = 1000): Snapshot => ({
  at,
  machines: [{ id: 'local', label: '', kind: 'local', error: null, unreadable: 0 }],
  sessions,
  usage: { fiveHour: null, sevenDay: null, rateLimitedUntil: null, source: null, asOf: null },
  conflicts: [],
  ended: [],
  codexUsage: { primary: null, secondary: null, asOf: null, source: null },
});

describe('poses', () => {
  it('follow the state and the current tool', () => {
    expect(poseOf(session({ state: 'waiting' }), 0)).toBe('wait');
    expect(poseOf(session({ activity: { kind: 'tool', name: 'Bash', target: 'ls' } }), 0)).toBe(
      'bash',
    );
    expect(poseOf(session({ activity: { kind: 'tool', name: 'Grep', target: null } }), 0)).toBe(
      'read',
    );
    expect(poseOf(session({ activity: { kind: 'tool', name: 'mcp__x', target: null } }), 0)).toBe(
      'tool',
    );
    expect(poseOf(session(), 0)).toBe('think');
  });

  it('fall asleep after five idle minutes', () => {
    const idle = session({ state: 'idle', lastActivity: 0 });
    expect(poseOf(idle, 60_000)).toBe('idle');
    expect(poseOf(idle, 6 * 60_000)).toBe('sleep');
  });
});

describe('the scene', () => {
  it('numbers sessions with the smallest free number and logs arrivals and departures', () => {
    const scene = new Scene(() => 0.5);
    scene.receive(snapshot([session(), session({ key: 'local/s-2', name: 'two' })]));
    expect(scene.actors.map((a) => a.number)).toEqual([1, 2]);
    scene.receive(snapshot([session({ key: 'local/s-2', name: 'two' })], 2000));
    scene.receive(
      snapshot(
        [
          session({ key: 'local/s-2', name: 'two' }),
          session({ key: 'local/s-3', startedAt: 3000 }),
        ],
        3000,
      ),
    );
    expect(scene.actors.map((a) => a.number)).toEqual([2, 1]);
    expect(scene.log.map((l) => [l.kind, l.number])).toEqual([
      ['attach', 1],
      ['attach', 2],
      ['end', 1],
      ['attach', 1],
    ]);
  });

  it('adds each reported event once, in time order', () => {
    const scene = new Scene(() => 0.5);
    const events = [
      { at: 500, kind: 'prompt' as const, name: null, text: 'do it' },
      { at: 700, kind: 'tool' as const, name: 'Read', text: 'a.rs' },
    ];
    scene.receive(snapshot([session({ events })]));
    scene.receive(snapshot([session({ events })]));
    expect(scene.log.filter((l) => l.kind !== 'attach').map((l) => l.at)).toEqual([500, 700]);
  });

  it('splashes on new tool calls and marks compaction', () => {
    const scene = new Scene(() => 0.5);
    scene.receive(snapshot([session()]));
    scene.receive(snapshot([session({ tools: 3, compactions: 1 })]));
    const actor = scene.actors[0];
    expect(actor.particles.length).toBeGreaterThan(0);
    expect(actor.compactUntil).toBeGreaterThan(scene.clock);
  });

  it('flashes when a session starts working and sends up embers while it writes', () => {
    const scene = new Scene(() => 0.5);
    scene.receive(snapshot([session({ state: 'idle', activity: { kind: 'none' } })], 1000));
    expect(scene.actors[0].glowAt).toBe(-1);
    scene.step(1, 0, false);
    expect(scene.actors[0].embers).toEqual([]);
    scene.receive(
      snapshot(
        [session({ tokens: { input: 10, output: 420, cacheRead: 30, cacheCreation: 40 } })],
        3000,
      ),
    );
    const actor = scene.actors[0];
    expect(actor.glowAt).toBe(scene.clock);
    expect(actor.outRate).toBe(100);
    for (let k = 0; k < 50; k++) scene.step(0.02, 0, false);
    // Working makes three embers a second and 100 tokens a second ten more: about 13 in a second.
    expect(actor.embers.length).toBeGreaterThanOrEqual(12);
    expect(actor.embers.length).toBeLessThanOrEqual(13);
    scene.step(0, 0, true);
    expect(actor.embers).toEqual([]);
  });

  it('passes the events after a session appeared, and the end of its turn, to its scene', () => {
    const scene = new Scene(() => 0.5);
    const old = { at: 500, kind: 'tool' as const, name: 'Read', text: 'a' };
    scene.receive(snapshot([session({ events: [old] })], 1000));
    const fed: unknown[] = [];
    scene.actors[0].ambient = { feed: (p) => fed.push(p), step: () => {}, draw: () => {} };
    const later = [
      old,
      { at: 1500, kind: 'tool' as const, name: 'Edit', text: 'b' },
      { at: 1600, kind: 'toolError' as const, name: 'Bash', text: 'c' },
      { at: 1700, kind: 'waiting' as const, name: null, text: null },
    ];
    scene.receive(snapshot([session({ events: later, state: 'idle' })], 2000));
    expect(fed).toEqual([{ kind: 'turnEnd' }, { kind: 'tool', tool: 'edit' }, { kind: 'error' }]);
  });

  it('keeps a finished subagent briefly, then lets it go', () => {
    const scene = new Scene(() => 0.5);
    const sub = {
      id: 'a1',
      agentType: 'Explore',
      description: 'look',
      finished: false,
      depth: 1,
      activity: { kind: 'thinking' as const },
      tools: 0,
      errors: 0,
      contextUsed: 100_000,
      lastActivity: null,
      model: null,
      effort: null,
      startedAt: null,
    };
    scene.receive(snapshot([session({ subagents: [sub] })]));
    scene.receive(snapshot([session({ subagents: [{ ...sub, finished: true }] })]));
    expect(scene.actors[0].subs.get('a1')?.doneAt).not.toBeNull();
    scene.step(2, 0, false);
    expect(scene.actors[0].subs.size).toBe(0);
  });

  it('springs toward the context level, and jumps there with reduced motion', () => {
    const scene = new Scene(() => 0.5);
    scene.receive(snapshot([session()]));
    scene.receive(
      snapshot([
        session({ context: { used: 180_000, window: 200_000, windowKnown: true, percent: 90 } }),
      ]),
    );
    scene.step(0.1, 0, false);
    const moving = scene.actors[0].level;
    expect(moving).toBeGreaterThan(0.5);
    expect(moving).toBeLessThan(0.9);
    scene.step(0, 0, true);
    expect(scene.actors[0].level).toBe(0.9);
    expect(scene.actors[0].particles).toEqual([]);
  });
});

describe('two sessions on the same file', () => {
  it('face each other, the left one looking right', () => {
    const scene = new Scene(() => 0.5);
    const [a, b, c] = ['a', 'b', 'c'].map((key) => session({ key }));
    scene.receive({
      ...snapshot([a, b, c]),
      conflicts: [
        { kind: 'sameFile', path: 'x.ts', sessions: ['b', 'a'] },
        { kind: 'sameFolder', cwd: '/w', sessions: ['a', 'c'] },
      ],
    });
    const [left, right, other] = scene.actors;
    left.x = 10;
    right.x = 200;
    const clashes = clashesOf(scene);
    expect(clashes).toEqual([{ left, right }]);
    const glares = glaresOf(clashes);
    expect([glares.get(left), glares.get(right), glares.get(other)]).toEqual([1, -1, undefined]);
  });
});
