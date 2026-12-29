import type { ChatDetail } from './chatPrefs';
import type { ChatItem } from './chatTypes';

/** The entries that are the agent's work rather than its words. */
export type StepItem = Extract<ChatItem, { kind: 'tool' | 'thinking' | 'approval' }>;
/** What the conversation draws in a line of its own: an entry, or steps folded into one. */
export type ChatRow = { kind: 'item'; item: ChatItem } | { kind: 'steps'; items: StepItem[] };

/** A step can be folded away. An approval that waits for the user never is. */
const foldable = (item: ChatItem): item is StepItem =>
  item.kind === 'tool' ||
  item.kind === 'thinking' ||
  (item.kind === 'approval' && item.status !== 'pending');

/**
 * The rows of `items`. In the compact view the steps between two messages are one row; a step by
 * itself is one line either way and stays as it is.
 */
export function rowsOf(items: readonly ChatItem[], detail: ChatDetail): ChatRow[] {
  if (detail !== 'compact') return items.map((item) => ({ kind: 'item', item }));
  const rows: ChatRow[] = [];
  let steps: StepItem[] = [];
  const flush = () => {
    if (steps.length === 1) rows.push({ kind: 'item', item: steps[0] });
    else if (steps.length) rows.push({ kind: 'steps', items: steps });
    steps = [];
  };
  for (const item of items) {
    if (foldable(item)) {
      steps.push(item);
      continue;
    }
    flush();
    rows.push({ kind: 'item', item });
  }
  flush();
  return rows;
}

/** Folded steps by what matters without unfolding them: how many, what runs now, what failed. */
export function stepsSummary(items: readonly StepItem[]) {
  const tools = items.filter((item) => item.kind === 'tool');
  return {
    count: tools.length,
    failed: tools.filter((tool) => tool.status === 'failed').length,
    running: tools.filter((tool) => tool.status === 'running').at(-1) ?? null,
    thinking: items.some((item) => item.kind === 'thinking' && item.seconds === null),
    edits: tools.flatMap((tool) => tool.edit ?? []),
  };
}

/** Where entry `id` is drawn: its row, and its place among the row's folded steps. */
export function placeOf(rows: readonly ChatRow[], id: number): { row: number; step: number } {
  for (const [row, shown] of rows.entries()) {
    if (shown.kind === 'item') {
      if (shown.item.id === id) return { row, step: -1 };
      continue;
    }
    const step = shown.items.findIndex((item) => item.id === id);
    if (step >= 0) return { row, step };
  }
  return { row: -1, step: -1 };
}
