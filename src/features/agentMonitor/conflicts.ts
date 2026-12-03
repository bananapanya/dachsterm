import { tr } from '../../lib/i18n';
import type { Conflict } from './types';

/**
 * The conflicts `key` takes part in, each naming the other sessions by their number on screen. A
 * session that has left the screen is left out of the names; a conflict with no one left is dropped.
 */
export function conflictLines(
  conflicts: readonly Conflict[],
  key: string,
  numberOf: ReadonlyMap<string, number>,
) {
  const lines: string[] = [];
  for (const conflict of conflicts) {
    if (!conflict.sessions.includes(key)) continue;
    const others = conflict.sessions
      .filter((k) => k !== key)
      .map((k) => numberOf.get(k))
      .filter((n): n is number => n !== undefined)
      .map((n) => `#${n}`);
    if (!others.length) continue;
    const sessions = others.join(' ');
    lines.push(
      conflict.kind === 'sameFile'
        ? tr('agentMonitor.conflictSameFile', { path: conflict.path, sessions })
        : tr('agentMonitor.conflictSameFolder', { path: conflict.cwd, sessions }),
    );
  }
  return lines;
}
