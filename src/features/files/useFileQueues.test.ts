import { describe, expect, it } from 'vitest';
import type { Transfer } from './TransferQueue';
import { uploadLanded } from './useFileQueues';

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
