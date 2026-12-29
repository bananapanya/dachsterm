import { describe, expect, it } from 'vitest';
import { placeOf, rowsOf, stepsSummary, type StepItem } from './chatRows';
import type { ChatItem } from './chatTypes';

let id = 0;
const tool = (status: 'running' | 'done' | 'failed' = 'done') =>
  ({
    kind: 'tool',
    id: ++id,
    call: `c${id}`,
    name: 'Bash',
    summary: 'ls',
    edit: null,
    body: '',
    status,
    output: '',
  }) as Extract<ChatItem, { kind: 'tool' }>;
const text = () => ({ kind: 'assistant', id: ++id, text: 'hi' }) as unknown as ChatItem;
const approval = (status: string) =>
  ({ kind: 'approval', id: ++id, status }) as unknown as ChatItem;

describe('the rows of a conversation', () => {
  it('folds the steps between two messages only in the compact view', () => {
    const items = [text(), tool(), tool(), text(), tool()];
    expect(rowsOf(items, 'normal')).toHaveLength(5);
    expect(rowsOf(items, 'compact').map((r) => r.kind)).toEqual(['item', 'steps', 'item', 'item']);
  });

  it('never folds away an approval that waits', () => {
    const items = [tool(), tool(), approval('pending'), tool(), approval('allowed')];
    const rows = rowsOf(items, 'compact');
    expect(rows.map((r) => r.kind)).toEqual(['steps', 'item', 'steps']);
    expect(rows[1]).toEqual({ kind: 'item', item: items[2] });
  });

  it('finds an entry inside the folded steps', () => {
    const items = [text(), tool(), tool()];
    const rows = rowsOf(items, 'compact');
    expect(placeOf(rows, items[0].id)).toEqual({ row: 0, step: -1 });
    expect(placeOf(rows, items[2].id)).toEqual({ row: 1, step: 1 });
    expect(placeOf(rows, -5)).toEqual({ row: -1, step: -1 });
  });

  it('says how many steps there are, what runs and what failed', () => {
    const steps: StepItem[] = [tool('failed'), tool(), tool('running')];
    expect(stepsSummary(steps)).toMatchObject({ count: 3, failed: 1, running: steps[2] });
  });
});
