import type { ChatProgram } from '../features/chat/chatPlaces';
import type { ChatPlace } from '../features/chat/chatSession';
import type { TerminalSession } from '../features/terminal/session';
import { tr } from '../lib/i18n';
import { folderProblem } from '../lib/shell';

export type ChatTarget = { place: ChatPlace; folder: string; program: ChatProgram };

type Terminal = Pick<
  TerminalSession,
  'kind' | 'localTarget' | 'profile' | 'snapshot' | 'disposed' | 'connectionId'
>;

/** The terminal's connection while it is up, for a chat to share instead of logging in again. */
export const viaOf = (terminal: Terminal) => () =>
  !terminal.disposed && terminal.snapshot().status === 'connected' ? terminal.connectionId : null;

/**
 * A chat where a terminal is: its server and shell folder, or this PC for a local shell. The
 * terminal is the one the sidebar follows, so a file, search or review tab leads to the terminal
 * it came from.
 */
export function targetOf(
  terminal: Terminal | undefined,
  program: ChatProgram,
  folder?: string,
): ChatTarget | string {
  if (!terminal) return tr('app.useChatTabs.noTerminalTabToFollow');
  const at = folder ?? terminal.snapshot().directory ?? '';
  const kind = terminal.kind;
  if (kind === 'local' && terminal.localTarget?.kind === 'shell')
    return { place: { kind: 'local', name: terminal.localTarget.name }, folder: at, program };
  if (kind !== 'ssh') return tr('app.useChatTabs.chatIsNotAvailableIn');
  return {
    place: { kind: 'ssh', profile: terminal.profile, via: viaOf(terminal) },
    folder: folderProblem(at) ? '' : at,
    program,
  };
}
