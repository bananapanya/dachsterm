import { quotePath, type LocalShell } from './shell';

/**
 * An option the app adds to an agent's start line, such as the status hooks' `--settings` (AW.1).
 * Restoring a tab and the agents' channel add theirs through the same function.
 */
export type AgentLineOption = { flag: string; value: string };

/** What `agent_hooks_launch` returns: the status hooks as a file of this PC and as `sh` JSON. */
export type LaunchHooks = { file: string | null; sh: string; powershell: string };

/** Where a start line is typed: a shell of this PC (a WSL one included) or a server's. */
export type LineShell = { shell: LocalShell; remote: boolean };

/**
 * The start line is typed at a prompt or sent through tmux, whose start command takes at most
 * 4096 bytes (`terminal_start.rs`); the folder goes beside it there.
 */
export const MAX_AGENT_LINE = 4000;

const programOf = (command: string) => /^\S+/.exec(command)?.[0] ?? '';
/** Whether a start line runs Claude Code, the agent the status hooks are for. */
export const startsClaude = (command: string) => programOf(command) === 'claude';
const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/**
 * The start line with the app's options after the program, each value quoted for the shell that
 * reads the line. A flag the line already has stays the user's, and a line that would grow past
 * `MAX_AGENT_LINE` stays as it was: the agent still starts, without the options.
 */
export function agentLine(
  command: string,
  where: LineShell,
  options: readonly AgentLineOption[],
): string {
  const program = programOf(command);
  const words = command.split(/\s+/);
  const added = options
    .filter((option) => !words.includes(option.flag))
    .map((option) => `${option.flag} ${quotePath(where.shell, option.value)}`);
  if (!program || !added.length) return command;
  const line = `${program} ${added.join(' ')}${command.slice(program.length)}`;
  return utf8Length(line) > MAX_AGENT_LINE ? command : line;
}

/**
 * The status hooks for a `claude` start line, or none for another program. This PC's shells read the
 * hooks from the app's file, since Windows PowerShell 5.1 drops the quotes inside an argument it
 * passes on; a WSL distribution and a server get the JSON itself, so nothing is left on them.
 */
export function statusHookOptions(
  command: string,
  where: LineShell,
  hooks: LaunchHooks | null,
): AgentLineOption[] {
  if (!startsClaude(command) || !hooks) return [];
  const value = where.remote || where.shell === 'wsl' ? hooks.sh : hooks.file;
  return value ? [{ flag: '--settings', value }] : [];
}
