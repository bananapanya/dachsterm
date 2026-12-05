import { agentPrograms } from '../features/agents/agentOptions';
import type { LaunchResult } from '../features/terminal/launch';
import type { TerminalSession } from '../features/terminal/session';
import {
  isAgentProgram,
  isSessionId,
  latestLine,
  resumeLine,
  type AgentRun,
} from '../lib/agentResume';
import type { TerminalLaunch } from '../lib/ipc';

/**
 * Continuing a tab's agent after a restart (AW.12): what a start line the app typed says about
 * its agent, and the one line a restored tab types to continue it.
 */

const words = (command: string) => command.trim().split(/\s+/);
const contains = (list: readonly string[], part: readonly string[]) =>
  part.length > 0 && list.some((_, i) => part.every((word, j) => list[i + j] === word));

/**
 * The agent a start line the app typed runs: the program, the mode of the agent start it used,
 * and the session it continues. Null for a line that starts no known agent. Options the app adds
 * (`--settings`) and a folder change before it (`cd … &&`) are skipped.
 */
export function agentStartOf(command: string): AgentRun | null {
  const list = words(command.split(/\s&&\s/).at(-1) ?? '');
  const program = list[0];
  if (!isAgentProgram(program)) return null;
  const options = agentPrograms.find((p) => p.command === program)!;
  const mode = options.modes.find((m) => contains(list, m.args))?.id;
  const flag = program === 'codex' ? 'resume' : '--resume';
  const after = list[list.indexOf(flag) + 1];
  const session = list.includes(flag) && after && isSessionId(after) ? after : undefined;
  return { program, ...(session ? { session } : {}), ...(mode ? { mode } : {}) };
}

/**
 * Notes the agent a typed start line runs, once it was typed or handed to tmux, and whether it
 * joined the agent channel (AW.10).
 */
export function noteAgentStart(
  session: Pick<TerminalSession, 'programStatus'>,
  launch: TerminalLaunch | undefined,
  result: LaunchResult,
  channel = false,
) {
  if (!launch || (result !== 'typed' && result !== 'sent')) return;
  const run = agentStartOf(launch.command);
  if (run) session.programStatus.noteStart(channel ? { ...run, channel: true } : run);
}

export type ResumeContext = {
  /** The user's choice: off restores tabs and folders only. */
  enabled: boolean;
  /** The tab reattaches to a tmux session, where its agent never stopped. */
  tmux: boolean;
  /** Sessions running now, in another tab or seen by the agent monitor. */
  alive: ReadonlySet<string>;
};

/**
 * The line a restored tab types to continue its agent, or null. A known session continues by its
 * ID, since a folder may hold several; otherwise the folder's most recent conversation does, and
 * `latest` says so. A session still running elsewhere and a tmux tab get nothing. Only a mode the
 * app started the agent in is added: a hand-started agent's mode is not known.
 */
export function resumePlan(
  agent: AgentRun | undefined,
  context: ResumeContext,
): { command: string; latest: boolean } | null {
  if (!agent || !context.enabled || context.tmux) return null;
  if (agent.session && context.alive.has(agent.session)) return null;
  const byId = agent.session ? resumeLine(agent.program, agent.session) : null;
  const options = agentPrograms.find((p) => p.command === agent.program);
  const mode = options?.modes.find((m) => m.id === agent.mode)?.args ?? [];
  const line = [byId ?? latestLine(agent.program), ...mode].join(' ');
  return { command: line, latest: !byId };
}
