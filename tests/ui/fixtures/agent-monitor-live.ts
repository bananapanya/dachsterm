// A made-up live feed for the agent monitor fixture: new tool events, growing output and a
// compaction now and then, so the animation can be watched. Not read from any machine.
import type { AgentEvent, Snapshot } from '../../../src/features/agentMonitor/types';
import { sampleSnapshot } from './agent-monitor-data';

const TOOLS: [string, string][] = [
  ['Bash', 'npm run typecheck'],
  ['Read', 'src/features/agentMonitor/scene.ts'],
  ['Edit', 'src/features/agentMonitor/rain.ts'],
  ['Grep', 'drawRain'],
  ['WebFetch', 'https://example.com/docs'],
  ['Bash', 'cargo test --workspace'],
];

/**
 * Snapshots that move on at each call. `usage` overrides the five-hour percentage (null keeps the
 * sample's); every twelfth call compacts the third session.
 */
export function liveFeed(start: number, usage: number | null) {
  const base = sampleSnapshot(start);
  const sessions = base.sessions.map((s) => ({ ...s, events: [...s.events] }));
  let tick = 0;
  return (now: number): Snapshot => {
    tick++;
    sessions.forEach((s, k) => {
      if (s.state !== 'working') return;
      if ((tick + k) % 2 === 0) {
        const [name, text] = TOOLS[(tick * 7 + k * 3) % TOOLS.length];
        const event: AgentEvent = {
          at: now,
          kind: tick % 9 === k ? 'toolError' : 'tool',
          name,
          text,
        };
        s.events.push(event);
        s.tools += 1;
        s.activity = { kind: 'tool', name, target: text };
      }
      s.tokens = { ...s.tokens, output: s.tokens.output + 800 + ((tick * 977 + k * 131) % 2400) };
      const percent = Math.min(97, s.context.percent + 0.6);
      s.context = { ...s.context, percent, used: Math.round((percent / 100) * s.context.window) };
    });
    const third = sessions[2];
    if (tick % 12 === 0) {
      third.compactions += 1;
      third.context = { ...third.context, percent: 28, used: 56_000 };
      third.events.push({ at: now, kind: 'compact', name: null, text: null });
    }
    if (tick % 15 === 5)
      sessions[0].events.push({ at: now, kind: 'prompt', name: null, text: '다음 단계 진행해줘' });
    for (const s of sessions) s.events = s.events.slice(-40);
    const fiveHour =
      usage === null ? base.usage.fiveHour : { usedPercentage: usage, resetsAt: now + 3_600_000 };
    return {
      ...base,
      at: now,
      sessions: sessions.map((s) => ({ ...s, events: [...s.events], lastActivity: now })),
      usage: { ...base.usage, fiveHour, asOf: now },
    };
  };
}
