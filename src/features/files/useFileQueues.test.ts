import { describe, expect, it } from 'vitest';
import type { Transfer } from './TransferQueue';
import { relistDelay, relistMs, uploadLanded } from './useFileQueues';

const transfer = (id: string, status: string, extra: Partial<Transfer> = {}): Transfer => ({
  id,
  profileId: 'p',
  connectionId: 'c1',
  name: id,
  direction: 'upload',
  done: 0,
  total: 0,
  status,
  message: '',
  ...extra,
});

describe('uploadLanded', () => {
  const before = new Map([
    ['a', 'running'],
    ['old', 'completed'],
  ]);

  it('is true once an upload over this connection finishes, in whichever window', () => {
    expect(uploadLanded(before, [transfer('a', 'completed')], 'c1')).toBe(true);
    // Small enough to come and finish between two readings.
    expect(uploadLanded(before, [transfer('new', 'completed')], 'c1')).toBe(true);
  });

  it('ignores the first reading, finished ones seen before, downloads and other connections', () => {
    expect(uploadLanded(null, [transfer('a', 'completed')], 'c1')).toBe(false);
    expect(uploadLanded(before, [transfer('old', 'completed')], 'c1')).toBe(false);
    expect(uploadLanded(before, [transfer('a', 'running')], 'c1')).toBe(false);
    expect(
      uploadLanded(before, [transfer('a', 'completed', { direction: 'download' })], 'c1'),
    ).toBe(false);
    expect(uploadLanded(before, [transfer('a', 'completed', { connectionId: 'c2' })], 'c1')).toBe(
      false,
    );
  });
});

describe('relistDelay', () => {
  it('lists at once for the first upload and the last, and every few seconds between them', () => {
    const more = [transfer('a', 'completed'), transfer('b', 'running')];
    expect(relistDelay(more, 'c1', 0, 100_000)).toBe(0);
    expect(relistDelay(more, 'c1', 99_000, 100_000)).toBe(relistMs - 1000);
    expect(relistDelay(more, 'c1', 95_000, 100_000)).toBe(0);
    expect(relistDelay([transfer('a', 'completed')], 'c1', 99_000, 100_000)).toBe(0);
  });

  it('does not wait for downloads, other connections or an upload that stopped', () => {
    const others = [
      transfer('b', 'running', { direction: 'download' }),
      transfer('c', 'running', { connectionId: 'c2' }),
      transfer('d', 'paused'),
    ];
    expect(relistDelay(others, 'c1', 99_000, 100_000)).toBe(0);
  });
});
