/** The agent CLIs whose sessions the app continues: the chat's programs and the monitor's. */
export type AgentProgram = 'claude' | 'codex';

/**
 * The agent a terminal tab runs, as the app knows it (AW.12): its program, the conversation when
 * known, and the mode the app started it in (an ID of the agent start's modes). Never a command
 * line, so a saved one cannot carry anything but these to the prompt it is typed at.
 */
export type AgentRun = {
  program: AgentProgram;
  session?: string;
  mode?: string;
  /** It joined the agent channel (AW.10): a restored tab joins again, with a new token. */
  channel?: true;
};

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Whether a value is an agent's session ID, the only thing typed after `--resume`. */
export const isSessionId = (value: string) => uuid.test(value);
export const isAgentProgram = (value: unknown): value is AgentProgram =>
  value === 'claude' || value === 'codex';

/**
 * The line a terminal runs to continue an agent's session in the agent's own screen. Typed at a
 * shell prompt, so nothing but the session's own UUID goes in; null for anything else.
 */
export function resumeLine(program: AgentProgram, session: string): string | null {
  if (!isSessionId(session)) return null;
  return program === 'codex' ? `codex resume ${session}` : `claude --resume ${session}`;
}

/** The line that continues the most recent conversation of the folder the shell is in. */
export const latestLine = (program: AgentProgram) =>
  program === 'codex' ? 'codex resume --last' : 'claude --continue';
