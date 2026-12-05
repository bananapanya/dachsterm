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

/** The mode and start way last used with an agent, or its plain first options. */
export function lastChoice(command: AgentCommand): AgentChoice {
  const plain = { program: command, mode: modesOf(command)[0].id, start: startsOf(command)[0].id };
  try {
    const entry = savedChoices()[command];
    if (!entry || typeof entry !== 'object') return plain;
    const { mode, start } = entry as { mode?: unknown; start?: unknown };
    return {
      program: command,
      mode: modesOf(command).some((m) => m.id === mode) ? (mode as string) : plain.mode,
      start: startsOf(command).some((s) => s.id === start) ? (start as string) : plain.start,
    };
  } catch {
    // Blocked storage or a damaged value: the plain options still start the agent.
    return plain;
  }
}

export function rememberChoice(choice: AgentChoice) {
  try {
    const { mode, start } = choice;
    localStorage.setItem(
      choiceKey,
      JSON.stringify({ ...savedChoices(), [choice.program]: { mode, start } }),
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
