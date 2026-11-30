import { describe, expect, it } from 'vitest';
import { finishedText, transferEvents, type TransferMemory } from './transferActivity';
import type { Transfer } from './TransferQueue';

const transfer = (id: string, status: string, extra: Partial<Transfer> = {}): Transfer => ({
  id,
  profileId: 'p1',
  connectionId: 'c1',
  name: `${id}.txt`,
  direction: 'upload',
  done: 0,
  total: 10,
  status,
  message: '',
  ...extra,
});

/** Feeds readings one after another and collects every event. */
function run(...readings: Transfer[][]) {
  let memory: TransferMemory | null = null;
  return readings.map((list) => {
    const next = transferEvents(memory, list);
    memory = next.memory;
    return next.events;
  });
}

describe('transfer activity', () => {
  it('reports nothing about what the first reading already holds', () => {
    const [events] = run([transfer('a', 'failed'), transfer('b', 'completed')]);
    expect(events).toEqual([]);
  });

  it('reports a failure once, as it happens', () => {
    const failed = transfer('a', 'failed', { message: '권한 없음' });
    const events = run([transfer('a', 'running')], [failed], [failed]);
    expect(events).toEqual([[], [{ kind: 'failed', transfer: failed }], []]);
  });

  it('reports what finished once the whole queue is done', () => {
    const events = run(
      [transfer('a', 'running'), transfer('b', 'queued')],
      [transfer('a', 'completed'), transfer('b', 'running')],
      [transfer('a', 'completed'), transfer('b', 'completed'), transfer('c', 'completed')],
      [transfer('a', 'completed'), transfer('b', 'completed'), transfer('c', 'completed')],
    );
    expect(events[1]).toEqual([]);
    expect(events[2]).toEqual([
      {
        kind: 'finished',
        transfers: [
          transfer('a', 'completed'),
          transfer('b', 'completed'),
          transfer('c', 'completed'),
        ],
      },
    ]);
    expect(events[3]).toEqual([]);
  });

  it('waits while a transfer is paused', () => {
    const events = run(
      [transfer('a', 'running'), transfer('b', 'running')],
      [transfer('a', 'completed'), transfer('b', 'paused')],
      [transfer('a', 'completed'), transfer('b', 'completed')],
    );
    expect(events[1]).toEqual([]);
    expect(events[2]).toHaveLength(1);
  });

  it('reports a failure in a queue that otherwise finished, and the rest together', () => {
    const events = run(
      [transfer('a', 'running'), transfer('b', 'running')],
      [transfer('a', 'completed'), transfer('b', 'failed')],
    );
    expect(events[1].map((e) => e.kind)).toEqual(['failed', 'finished']);
  });

  it('names one transfer, or the first and how many more', () => {
    expect(finishedText([transfer('a', 'completed')])).toBe('a.txt');
    expect(finishedText([transfer('a', 'completed'), transfer('b', 'completed')])).toBe(
      'a.txt 외 1건',
    );
  });
});
