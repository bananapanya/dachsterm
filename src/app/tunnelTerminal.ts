import type { TerminalSession } from '../features/terminal/session';
import type { Profile } from '../lib/ipc';

type Tab = Pick<TerminalSession, 'kind' | 'profile' | 'snapshot'>;

/** Where a session's connection ends up: a tunnel through another server would reach elsewhere. */
const server = (p: Profile) => [p.host, p.port, p.username, ...(p.jumpIds ?? [])].join('\n');

/** An SSH tab of the saved session that connected to the server the session names now. */
export const onSavedServer = (s: Tab, saved: Profile) =>
  s.kind === 'ssh' && s.profile.id === saved.id && server(s.profile) === server(saved);

/**
 * A connected terminal tab of the saved session, for a tunnel to run over. A tab that connected
 * before the session was pointed at another server is left out: it is still on the old one.
 */
export function tunnelTerminal<T extends Tab>(sessions: readonly T[], saved: Profile) {
  return sessions.find((s) => onSavedServer(s, saved) && s.snapshot().status === 'connected');
}
