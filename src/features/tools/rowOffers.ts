import type { MessageKey } from '../../lib/i18n';
import type { CheckRow } from './portCheck';
import { sameSource, type Source } from '../../lib/sourceLink';

/** Why an open port cannot be opened on this PC right now. */
export type ForwardBlock = 'forbidden' | 'noTerminal';

export const forwardBlockHint: Record<ForwardBlock, MessageKey> = {
  forbidden: 'tools.rowOffers.forbidden',
  noTerminal: 'tools.rowOffers.noTerminal',
};

/**
 * Where a port check's row can go besides copying and checking it again. `checkedFrom` is the
 * source the list came from and `source` the one chosen now; `terminal` is whether a terminal tab
 * of that session is connected, as the tunnel runs over it.
 */
export function rowOffers(
  row: CheckRow,
  checkedFrom: Source | null,
  source: Source | null,
  terminal: boolean,
): { trace: boolean; forward: 'ready' | ForwardBlock | null } {
  // A trace says where replies stop, which is what a port that is not open leaves unanswered.
  const trace = row.outcome !== 'open' && checkedFrom !== null;
  // A result seen from another place says nothing about what this session's server can reach.
  if (row.outcome !== 'open' || checkedFrom?.kind !== 'remote' || !sameSource(checkedFrom, source))
    return { trace, forward: null };
  // Found open by a command on the server: the server refuses the channels a tunnel needs.
  if (row.method !== 'direct') return { trace, forward: 'forbidden' };
  return { trace, forward: terminal ? 'ready' : 'noTerminal' };
}
