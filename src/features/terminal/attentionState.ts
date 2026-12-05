import type { ProgramSummary } from './programStatus';

export type PaneAttentionState = 'blocked' | 'done' | 'error';

/**
 * What a tab's pane outlines. Working stays with the tab's badge: an outline on every busy pane
 * would leave nothing that says "look here".
 */
export function paneAttention(summary: Pick<ProgramSummary, 'state'> | null) {
  if (!summary || summary.state === 'working') return null;
  return summary.state satisfies PaneAttentionState;
}
