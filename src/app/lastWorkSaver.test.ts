import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LastWorkSaver } from './lastWorkSaver';
import type { SavedWorkspace } from './workspaceSnapshot';

const work = (label: string): SavedWorkspace => ({
  v: 2,
  root: {
    type: 'group',
    active: 0,
    tabs: [{ kind: 'local', targetId: 'pwsh', label }],
  },
  focused: 0,
  tunnels: [],
  folders: [],
});

function setup() {
  let now: SavedWorkspace | null = work('a');
  const writes: (SavedWorkspace | null)[] = [];
  const write = vi.fn(async (data: SavedWorkspace | null) => void writes.push(data));
  const saver = new LastWorkSaver({ capture: async () => now, write });
  return { saver, writes, write, set: (next: SavedWorkspace | null) => (now = next) };
}

describe('keeping the last work', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('writes nothing while held, then gathers two seconds of changes into one write', async () => {
    const { saver, writes } = setup();
    saver.changed();
    await vi.advanceTimersByTimeAsync(5000);
    expect(writes).toEqual([]);
    saver.release();
    saver.changed();
    await vi.advanceTimersByTimeAsync(1000);
    saver.changed();
    await vi.advanceTimersByTimeAsync(999);
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toEqual([work('a')]);
  });

  it('does not write the same work twice, and writes an empty window as nothing kept', async () => {
    const { saver, writes, set } = setup();
    saver.release();
    saver.changed();
    await vi.advanceTimersByTimeAsync(2000);
    saver.changed();
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toHaveLength(1);
    set(null);
    saver.changed();
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toEqual([work('a'), null]);
  });

  it('writes once more at a normal close and never after; a held one keeps the work before', async () => {
    const { saver, writes, set } = setup();
    saver.release();
    set(work('b'));
    await saver.finish();
    expect(writes).toEqual([work('b')]);
    saver.changed();
    await vi.advanceTimersByTimeAsync(5000);
    expect(writes).toHaveLength(1);
    const held = setup();
    held.saver.changed();
    await held.saver.finish();
    expect(held.writes).toEqual([]);
  });

  it('keeps the work from before when the capture or the write fails, and tries again', async () => {
    const { saver, writes, write } = setup();
    saver.release();
    write.mockRejectedValueOnce(new Error('busy'));
    saver.changed();
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toEqual([]);
    saver.changed();
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toEqual([work('a')]);
    const failing = new LastWorkSaver({
      capture: () => Promise.reject(new Error('not shown')),
      write,
    });
    failing.release();
    failing.changed();
    await vi.advanceTimersByTimeAsync(2000);
    expect(write).toHaveBeenCalledTimes(2);
  });
});
