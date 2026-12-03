// Made-up sessions for the agent monitor fixture. Not read from any machine.
import type {
  AgentEvent,
  SessionView,
  Snapshot,
  SubagentView,
} from '../../../src/features/agentMonitor/types';

const minute = 60_000;

function series(seed: number, busy: number) {
  let v = 0;
  let s = seed;
  return Array.from({ length: 180 }, () => {
    s = (s * 9301 + 49297) % 233280;
    v = Math.max(0, v * 0.6 + (s / 233280 < busy ? (s % 4000) + 500 : 0));
    return Math.round(v);
  });
}

function session(
  now: number,
  over: Partial<SessionView> & Pick<SessionView, 'key' | 'name'>,
): SessionView {
  return {
    machine: 'local',
    sessionId: over.key.split('/')[1],
    pid: 100,
    title: null,
    cwd: `E:/Work/${over.name}`,
    entrypoint: 'cli',
    version: '2.1.80',
    state: 'working',
    waitingFor: null,
    stateSince: now - minute,
    startedAt: now - 47 * minute,
    activity: { kind: 'thinking' },
    model: 'claude-opus-5-5',
    context: { used: 120_000, window: 1_000_000, windowKnown: true, percent: 12 },
    tokens: { input: 900, output: 182_000, cacheRead: 21_000_000, cacheCreation: 410_000 },
    partial: false,
    costUsd: null,
    tools: 120,
    errors: 1,
    compactions: 0,
    lastPrompt: 'AM.3 화면을 시안대로 이식해줘',
    gitBranch: 'feat/am-agent-monitor',
    lastActivity: now - 2000,
    subagents: [],
    events: [],
    series: series(over.name.length * 31, 0.35),
    warnings: [],
    ...over,
  };
}

const sub = (
  id: string,
  agentType: string,
  description: string,
  contextUsed: number,
  finished = false,
): SubagentView => ({
  id,
  agentType,
  description,
  finished,
  depth: 1,
  activity: { kind: 'tool', name: 'Grep', target: 'generate_handler!' },
  tools: 14,
  errors: 0,
  contextUsed,
  lastActivity: null,
});

const events = (now: number, list: [number, AgentEvent['kind'], string | null, string | null][]) =>
  list.map(([ago, kind, name, text]) => ({ at: now - ago * 1000, kind, name, text }));

export function sampleSnapshot(now: number): Snapshot {
  return {
    at: now,
    machines: [
      { id: 'local', label: '', kind: 'local', error: null, unreadable: 0 },
      { id: 'wsl:Ubuntu-24.04', label: 'Ubuntu-24.04', kind: 'wsl', error: null, unreadable: 0 },
      { id: 'ssh:c1', label: 'build-server', kind: 'ssh', error: null, unreadable: 0 },
    ],
    sessions: [
      session(now, {
        key: 'local/a1',
        name: 'dachsterm',
        activity: { kind: 'tool', name: 'Edit', target: 'src/features/agentMonitor/scene.ts' },
        context: { used: 610_000, window: 1_000_000, windowKnown: true, percent: 61 },
        subagents: [sub('x1', 'Explore', 'IPC 등록 위치 찾기', 90_000)],
        events: events(now, [
          [120, 'prompt', null, 'AM.3 화면을 시안대로 이식해줘'],
          [95, 'tool', 'Read', 'docs/roadmap.md'],
          [80, 'subagentStart', 'Explore', 'IPC 등록 위치 찾기'],
          [40, 'tool', 'Edit', 'src/features/agentMonitor/scene.ts'],
        ]),
      }),
      session(now, {
        key: 'local/a2',
        name: 'dachsterm-2',
        state: 'waiting',
        waitingFor: 'Bash: cargo test --workspace --locked',
        stateSince: now - 95_000,
        context: { used: 94_000, window: 200_000, windowKnown: false, percent: 47 },
        warnings: [{ kind: 'longWait', seconds: 95 }],
        events: events(now, [
          [100, 'tool', 'Bash', 'npm run typecheck'],
          [96, 'toolError', 'Bash', 'cargo clippy -- -D warnings'],
          [95, 'waiting', null, 'Bash: cargo test --workspace --locked'],
        ]),
      }),
      session(now, {
        key: 'wsl:Ubuntu-24.04/b1',
        machine: 'wsl:Ubuntu-24.04',
        name: 'claude-dash',
        model: 'claude-sonnet-5-5',
        activity: { kind: 'tool', name: 'Bash', target: 'cargo build --release' },
        context: { used: 166_000, window: 200_000, windowKnown: true, percent: 83 },
        compactions: 1,
        subagents: [
          sub('y1', 'Plan', '전송 큐 리팩터 설계', 150_000),
          sub('y2', 'general', 'macOS 빌드 로그 분석', 40_000),
        ],
        warnings: [{ kind: 'contextHigh', percent: 83 }],
        events: events(now, [
          [60, 'compact', null, null],
          [30, 'subagentStart', 'Plan', '전송 큐 리팩터 설계'],
          [12, 'tool', 'Bash', 'cargo build --release'],
        ]),
      }),
      session(now, {
        key: 'ssh:c1/c1',
        machine: 'ssh:c1',
        name: 'infra',
        model: 'claude-haiku-5-5',
        state: 'idle',
        activity: { kind: 'none' },
        stateSince: now - 12 * minute,
        lastActivity: now - 12 * minute,
        context: { used: 18_000, window: 200_000, windowKnown: false, percent: 9 },
        series: series(7, 0.03),
        events: events(now, [[720, 'tool', 'Read', '/etc/nginx/nginx.conf']]),
      }),
    ],
    usage: {
      fiveHour: { usedPercentage: 58, resetsAt: now + 72 * minute },
      sevenDay: { usedPercentage: 34, resetsAt: now + 3 * 24 * 60 * minute },
      rateLimitedUntil: null,
      source: null,
      asOf: now - 12 * minute,
    },
    conflicts: [
      {
        kind: 'sameFile',
        path: 'src/features/agentMonitor/scene.ts',
        sessions: ['local/a1', 'local/a2'],
      },
    ],
  };
}
