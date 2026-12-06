// Made-up sessions for the agent monitor fixture. Not read from any machine.
import type {
  AgentEvent,
  EndedView,
  SessionView,
  Snapshot,
  SubagentView,
} from '../../../src/features/agentMonitor/types';

const minute = 60_000;

function session(
  now: number,
  over: Partial<SessionView> & Pick<SessionView, 'key' | 'name'>,
): SessionView {
  return {
    machine: 'local',
    program: 'claude',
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
    effort: 'high',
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
    warnings: [],
    messages: [],
    resources: { cpu: 3.4, memory: 412 * 1024 ** 2, processes: 5 },
    ...over,
  };
}

const sub = (
  now: number,
  id: string,
  agentType: string,
  description: string,
  contextUsed: number,
  model: string,
  finished = false,
): SubagentView => ({
  id,
  agentType,
  description,
  model,
  effort: 'medium',
  startedAt: now - 3 * minute - contextUsed / 100,
  finished,
  depth: 1,
  activity: { kind: 'tool', name: 'Grep', target: 'generate_handler!' },
  tools: 14,
  errors: 0,
  contextUsed,
  lastActivity: finished ? now - minute : null,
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
        subagents: [sub(now, 'x1', 'Explore', 'IPC 등록 위치 찾기', 90_000, 'claude-haiku-5-5')],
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
          sub(now, 'y1', 'Plan', '전송 큐 리팩터 설계', 150_000, 'claude-fable-5-2'),
          sub(now, 'y2', 'general', 'macOS 빌드 로그 분석', 40_000, 'claude-sonnet-5-5', true),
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
    ended: [
      ended(now, 'local', 1, 'E:/Work/old-feature', 3 * 60, true, '로그인 화면 고쳐줘'),
      ended(now, 'ssh:c1', 2, '/srv/gone-app', 26 * 60, false, 'deploy script'),
      ended(now, 'wsl:Ubuntu-24.04', 3, '/home/u/notes', 50 * 60, null, null),
      // Running again: left out of the rows.
      { ...ended(now, 'local', 4, 'E:/Work/again', 90, true, null), sessionId: 'a2' },
      // Older than a week.
      ended(now, 'local', 5, 'E:/Work/too-old', 8 * 24 * 60, true, null),
    ],
    codexUsage: { primary: null, secondary: null, asOf: null, source: null },
  };
}

/**
 * The sample with a running Codex session after the others, a Codex session that ended an hour
 * ago (its row named by its thread) and Codex's own usage, a plan with one window.
 */
export function withCodex(snapshot: Snapshot, now: number): Snapshot {
  const id = '019a6f1e-7c2d-7b3e-8f4a-5b6c7d8e9f00';
  const running = session(now, {
    key: `local/${id}`,
    name: 'pocket-api',
    program: 'codex',
    pid: 0,
    title: '로그 회전 추가',
    entrypoint: 'codex_cli_rs',
    version: '0.155.1',
    model: 'gpt-6.2-astra',
    effort: 'medium',
    context: { used: 68_000, window: 272_000, windowKnown: true, percent: 25 },
    tokens: { input: 52_000, output: 9_400, cacheRead: 410_000, cacheCreation: 0 },
    tools: 6,
    errors: 0,
    lastPrompt: '로그 파일이 커지지 않게 회전 추가해줘',
    gitBranch: 'feat/log-rotate',
    activity: { kind: 'tool', name: 'exec_command', target: 'cargo test' },
    events: events(now, [[20, 'tool', 'exec_command', 'cargo test']]),
  });
  const gone: EndedView = {
    ...ended(now, 'local', 6, 'E:/Work/pocket-web', 60, true, '첫 화면 정리'),
    program: 'codex',
  };
  return {
    ...snapshot,
    sessions: [...snapshot.sessions, running],
    ended: [...snapshot.ended, gone],
    codexUsage: {
      primary: { usedPercentage: 41, windowMinutes: 300, resetsAt: now + 95 * minute },
      secondary: null,
      asOf: now - 20_000,
      source: running.key,
    },
  };
}

/**
 * The sample with messages between agents: the first session tells the second (both list it), its
 * subagent reports to it, and the second writes to a session that is not running. IDs carry `now`,
 * so each new sample's messages are new to the screen.
 */
export function withMessages(snapshot: Snapshot, now: number): Snapshot {
  const [lead, worker] = snapshot.sessions;
  const side = (s: SessionView, agent: string | null = null, name = s.name) => ({
    session: s.key,
    agent,
    name,
  });
  const merge = {
    id: `merge-${now}`,
    at: now - 1500,
    from: side(lead),
    to: side(worker),
    summary: 'Merge done, all checks green',
  };
  const found = {
    id: `found-${now}`,
    at: now - 30_000,
    from: side(lead, 'x1', 'IPC lookup'),
    to: side(lead),
    summary: 'generate_handler is in lib.rs',
  };
  const away = {
    id: `away-${now}`,
    at: now - 60_000,
    from: side(worker),
    to: { session: null, agent: null, name: 'gone-worker' },
    summary: 'Please rebase onto dev',
  };
  return {
    ...snapshot,
    sessions: snapshot.sessions.map((s) =>
      s === lead
        ? { ...s, messages: [found, merge] }
        : s === worker
          ? { ...s, messages: [away, merge] }
          : s,
    ),
  };
}

/** The UUID of made-up ended session `n`. */
export const endedId = (n: number) => `0f8e5f8c-3a6b-4c1e-9d2a-${String(n).padStart(12, '0')}`;

function ended(
  now: number,
  machine: string,
  n: number,
  cwd: string,
  minutesAgo: number,
  folderExists: boolean | null,
  firstPrompt: string | null,
): EndedView {
  return {
    key: `${machine}/${endedId(n)}`,
    machine,
    program: 'claude',
    sessionId: endedId(n),
    cwd,
    gitBranch: n === 1 ? 'feat/login' : null,
    firstPrompt,
    modified: now - minutesAgo * minute,
    folderExists,
  };
}
