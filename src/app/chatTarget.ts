import type { ChatProgram } from '../features/chat/chatPlaces';
import type { ChatPlace } from '../features/chat/chatSession';
import type { TerminalSession } from '../features/terminal/session';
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
  if (!terminal) return '따라갈 터미널 탭이 없습니다. 터미널 탭을 고르거나 위치를 고정하세요.';
  const at = folder ?? terminal.snapshot().directory ?? '';
  const kind = terminal.kind;
  if (kind === 'local' && terminal.localTarget?.kind === 'shell')
    return { place: { kind: 'local', name: terminal.localTarget.name }, folder: at, program };
  if (kind !== 'ssh') return '이 탭에서는 채팅을 열 수 없습니다. SSH나 로컬 셸 탭을 고르세요.';
  return {
    place: { kind: 'ssh', profile: terminal.profile, via: viaOf(terminal) },
    folder: folderProblem(at) ? '' : at,
    program,
  };
}
