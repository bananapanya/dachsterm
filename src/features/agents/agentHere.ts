import { tr } from '../../lib/i18n';
import { folderProblem } from '../../lib/shell';
import { programOf, type AgentChoice, type AgentOption } from './agentOptions';
import { nameToken } from './presets';

/** The agents a tab menu starts in the folder its shell is in. */
export type AgentCommand = 'claude' | 'codex';

const choiceKey = 'dachsterm.agentHere';

const program = (command: AgentCommand) => programOf(command)!;
export const modesOf = (command: AgentCommand): readonly AgentOption[] => program(command).modes;
/** Start ways that need no name, so the dialog asks only for a folder and two choices. */
export const startsOf = (command: AgentCommand): readonly AgentOption[] =>
  program(command).starts.filter((start) => !start.args.includes(nameToken));

/** The saved choices by agent. A damaged value reads as none, so a new choice replaces it. */
function savedChoices(): Record<string, unknown> {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(choiceKey) ?? 'null');
  } catch {
    // Not JSON: nothing was saved that can be read.
    return {};
  }
  return saved && typeof saved === 'object' && !Array.isArray(saved)
    ? (saved as Record<string, unknown>)
    : {};
}

/** A stored `{ mode, start }` read as a choice; an unknown or missing part is the plain option. */
export function choiceOf(command: AgentCommand, entry: unknown): AgentChoice {
  const { mode, start, channel } = (entry && typeof entry === 'object' ? entry : {}) as {
    mode?: unknown;
    start?: unknown;
    channel?: unknown;
  };
  return {
    ...(channel === true ? { channel } : {}),
    program: command,
    mode: modesOf(command).some((m) => m.id === mode) ? (mode as string) : modesOf(command)[0].id,
    start: startsOf(command).some((s) => s.id === start)
      ? (start as string)
      : startsOf(command)[0].id,
  };
}

/** The mode and start way last used with an agent, or its plain first options. */
export function lastChoice(command: AgentCommand): AgentChoice {
  try {
    return choiceOf(command, savedChoices()[command]);
  } catch {
    // Blocked storage or a damaged value: the plain options still start the agent.
    return choiceOf(command, null);
  }
}

/**
 * Whether the agent last started from the agent start window joined the agent channel (AW.10).
 * Continuing a session from the monitor or a chat in a terminal follows the same choice.
 */
export const channelChosen = (command: AgentCommand) => lastChoice(command).channel === true;

export const isAgentCommand = (value: unknown): value is AgentCommand =>
  value === 'claude' || value === 'codex';

/** Remembers only whether the agent joins the agent channel, as a start from a preset chooses. */
export function rememberChannel(command: AgentCommand, joins: boolean) {
  const last = lastChoice(command);
  rememberChoice({
    program: last.program,
    mode: last.mode,
    start: last.start,
    ...(joins ? { channel: true } : {}),
  });
}

export function rememberChoice(choice: AgentChoice) {
  try {
    const { mode, start, channel } = choice;
    localStorage.setItem(
      choiceKey,
      JSON.stringify({ ...savedChoices(), [choice.program]: { mode, start, channel } }),
    );
  } catch {
    // Not remembered: the next start offers the plain options again.
  }
}

/**
 * Why the folder cannot be used, or null. A server folder is typed after `cd` and must be
 * absolute; a folder of this PC is where the shell starts, and the backend checks that it exists.
 */
export function startFolderProblem(remote: boolean, folder: string): string | null {
  if (remote) return folderProblem(folder);
  return /\p{Cc}/u.test(folder) || folder.length > 4096 ? tr('lib.shell.checkFolderPath') : null;
}

export const MAX_FAVORITE_NAME = 60;

/** Whether a folder favorite's name cannot be kept. */
export const favoriteNameProblem = (name: string) =>
  !name.trim() || name.length > MAX_FAVORITE_NAME || /\p{Cc}/u.test(name);

/** The name a favorite gets when none is typed: the folder's last part, else the session's. */
export function defaultFavoriteName(folder: string, sessionName: string) {
  const last =
    folder
      .split(/[\\/]+/)
      .filter(Boolean)
      .pop() ?? '';
  return (last || sessionName).slice(0, MAX_FAVORITE_NAME);
}
