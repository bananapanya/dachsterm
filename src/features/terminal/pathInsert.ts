import { isMac } from '../../lib/platform';
import { localShell, quotePath } from '../../lib/shell';
import type { TerminalSession } from './session';
import { localTargetOf } from './sessionKind';

/**
 * Puts text at a tab's cursor as a paste, followed by a space and never by Enter, so the user
 * reads it before running anything. False when the tab is not connected: nothing was typed.
 */
export function insertText(session: TerminalSession, text: string) {
  if (session.snapshot().status !== 'connected') return false;
  session.terminal.paste(`${text} `);
  session.terminal.focus();
  return true;
}

/** A path of the tab's own files, written for the shell the tab runs. */
export function quotedPath(session: Pick<TerminalSession, 'kind' | 'localTarget'>, path: string) {
  const local = localTargetOf(session);
  return quotePath(local ? localShell(local, isMac) : 'posix', path);
}
