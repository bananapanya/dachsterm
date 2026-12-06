/** What `agent_monitor_poll` returns: the `agent-monitor` crate's `Snapshot`, in camelCase. */

import type { AgentProgram } from '../../lib/agentResume';
import type { AgentMessage } from './agentMessages';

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
  /** The agent the session is. */
  program: AgentProgram;
  sessionId: string;
  /** 0 where the session's files do not tell it (Codex). */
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
  warnings: Warning[];
  /** Messages the session or its subagents sent or received lately, oldest first. */
  messages: AgentMessage[];
  /**
   * What the session's process and the processes it started use on their machine: CPU as a share
   * of all its processors (null on the first reading). Null where they could not be read.
   */
  resources: { cpu: number | null; memory: number; processes: number } | null;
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

/** One of the account's Codex usage windows, as its rollouts record it. */
export type CodexWindow = {
  usedPercentage: number;
  /** 300 for five hours, 10080 for a week. */
  windowMinutes: number | null;
  resetsAt: number | null;
};
/** Codex's own usage, apart from Claude Code's: another account, other windows. */
export type CodexUsageView = {
  primary: CodexWindow | null;
  /** Null where the plan has one window only. */
  secondary: CodexWindow | null;
  /** When the rollout record that held them was written. */
  asOf: number | null;
  /** The running session whose rollout gave the numbers. */
  source: string | null;
};

export type Conflict =
  | { kind: 'sameFile'; path: string; sessions: string[] }
  | { kind: 'sameFolder'; cwd: string; sessions: string[] };

/**
 * A session that has ended lately: only what the start of its transcript says. `program` is what
 * continues it. A Codex session's `firstPrompt` is its thread's name when it has one.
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
  codexUsage: CodexUsageView;
};
