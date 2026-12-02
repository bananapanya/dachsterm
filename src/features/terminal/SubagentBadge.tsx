import { tr } from '../../lib/i18n';
import { useSyncExternalStore } from 'react';
import type { ProgramStatus } from './programStatus';
import { runningSubagents, subagentLines, type TerminalSubagent } from './subagents';

export const useSubagents = (status: ProgramStatus) =>
  useSyncExternalStore(status.subagents.subscribe, status.subagents.snapshot);

/** What a tab says of its subagents, or nothing while none runs. */
export const subagentCountText = (list: readonly TerminalSubagent[]) => {
  const count = runningSubagents(list);
  return count ? tr('terminal.subagents.count', { count }) : '';
};

/**
 * How many subagents the tab's agent runs (AC.8), shown only while one does. The tooltip lists
 * each one's type, state and time, timed when the pointer comes over it.
 */
export function SubagentBadge({ list }: { list: readonly TerminalSubagent[] }) {
  const text = subagentCountText(list);
  if (!text) return null;
  return (
    <small
      className="program-subagents"
      onPointerEnter={(e) => {
        e.currentTarget.title = subagentLines(list, Date.now()).join('\n');
      }}
    >
      {text}
    </small>
  );
}
