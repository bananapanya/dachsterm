/** What `agent_monitor_poll` returns: the `agent-monitor` crate's `Snapshot`, in camelCase. */

import type { AgentProgram } from '../../lib/agentResume';

export type MachineKind = 'local' | 'wsl' | 'ssh';
export type MachineView = {
  id: string;
  /** Empty for this PC; the distribution or the saved session's name otherwise. */
  label: string;
  kind: MachineKind;
  /** Why the machine could not be read this time, in the display language. */
  error: string | null;
  unreadable: number;
};

export type SessionState = 'working' | 'waiting' | 'idle';
export type Activity =
  { kind: 'none' } | { kind: 'thinking' } | { kind: 'tool'; name: string; target: string | null };

export type EventKind =
  | 'prompt'
  | 'tool'
  | 'toolError'
  | 'compact'
  | 'subagentStart'
  | 'subagentEnd'
  | 'waiting'
  | 'rateLimited';
export type AgentEvent = { at: number; kind: EventKind; name: string | null; text: string | null };

export type Tokens = { input: number; output: number; cacheRead: number; cacheCreation: number };

export type Warning =
  | { kind: 'longWait'; seconds: number }
  | { kind: 'contextHigh'; percent: number }
  | { kind: 'stalled'; seconds: number }
  | { kind: 'repeatedFailure'; target: string }
  | { kind: 'repeatedEdit'; path: string; count: number }
  | { kind: 'rateLimited'; until: number };

export type SubagentView = {
  id: string;
  agentType: string | null;
  description: string | null;
  model: string | null;
  effort: string | null;
  startedAt: number | null;
  finished: boolean;
  depth: number;
  activity: Activity;
  tools: number;
  errors: number;
  contextUsed: number;
  lastActivity: number | null;
};

export type SessionView = {
  /** `<machine>/<sessionId>`: the same across polls. */
  key: string;
  machine: string;
  sessionId: string;
  pid: number;
  name: string;
  title: string | null;
  cwd: string | null;
  entrypoint: string | null;
  version: string | null;
  state: SessionState;
  waitingFor: string | null;
  stateSince: number | null;
  startedAt: number | null;
  activity: Activity;
  model: string | null;
  effort: string | null;
  context: { used: number; window: number; windowKnown: boolean; percent: number };
  tokens: Tokens;
  /** Reading began partway through a long transcript: totals cover only what was read. */
  partial: boolean;
  costUsd: number | null;
  tools: number;
  errors: number;
  compactions: number;
  lastPrompt: string | null;
  gitBranch: string | null;
  lastActivity: number | null;
  subagents: SubagentView[];
  events: AgentEvent[];
  /** The context in use over time, `[ms, tokens]`, oldest first, one point per change. */
  contextHistory: [number, number][];
  warnings: Warning[];
};

export type LimitWindow = { usedPercentage: number; resetsAt: number | null };
export type UsageView = {
  fiveHour: LimitWindow | null;
  sevenDay: LimitWindow | null;
  rateLimitedUntil: number | null;
  /** The running session whose status line gave the numbers, if it still runs. */
  source: string | null;
  /** When that status line was written; the numbers may be from a session that has ended. */
  asOf: number | null;
};

export type Conflict =
  | { kind: 'sameFile'; path: string; sessions: string[] }
  | { kind: 'sameFolder'; cwd: string; sessions: string[] };

/**
 * A session that has ended lately: only what the start of its transcript says. `program` is what
 * continues it; Codex sessions come with the Codex monitor.
 */
export type EndedView = {
  /** `<machine>/<sessionId>`, as a running session's key. */
  key: string;
  machine: string;
  program: AgentProgram;
  sessionId: string;
  cwd: string;
  gitBranch: string | null;
  firstPrompt: string | null;
  /** When the transcript was last written, in ms. */
  modified: number;
  /** False when the folder is gone; null when it could not be checked. */
  folderExists: boolean | null;
};

export type Snapshot = {
  at: number;
  machines: MachineView[];
  sessions: SessionView[];
  usage: UsageView;
  conflicts: Conflict[];
  /** Each machine's ended sessions from its latest listing, newest first. */
  ended: EndedView[];
};
