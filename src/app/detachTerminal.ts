import type { TerminalSession } from '../features/terminal/session';
import { call } from '../lib/ipc';
import { windowStart } from './lastWorkCapture';
import type { WindowBounds } from './workspaceSnapshot';

export type { WindowBounds };

/**
 * Moves a tab's connection to a window of its own. The window takes along the tab's folder and
 * agent for the last work (AW.12), and a restored window its place on screen.
 */
export const detachTerminal = (session: TerminalSession, bounds?: WindowBounds) =>
  call('detach_terminal', {
    id: session.connectionId,
    profile: session.profile,
    cols: session.terminal.cols,
    rows: session.terminal.rows,
    bounds,
    restore: windowStart(session),
  });
