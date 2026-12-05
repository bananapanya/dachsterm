/** The agent CLIs whose sessions the app continues: the chat's programs and the monitor's. */
export type AgentProgram = 'claude' | 'codex';

/**
 * The line a terminal runs to continue an agent's session in the agent's own screen. Typed at a
 * shell prompt, so nothing but the session's own UUID goes in; null for anything else.
 */
export function resumeLine(program: AgentProgram, session: string): string | null {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(session)) return null;
  return program === 'codex' ? `codex resume ${session}` : `claude --resume ${session}`;
}
