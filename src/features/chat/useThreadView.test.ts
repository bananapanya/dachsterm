import { describe, expect, it } from 'vitest';
import { olderStart, pageSize, startShowing, windowStart } from './useThreadView';

describe('the window over a long conversation', () => {
  it('draws everything of a short one and the newest page of a long one', () => {
    expect(windowStart(0, null)).toBe(0);
    expect(windowStart(pageSize, null)).toBe(0);
    expect(windowStart(pageSize + 30, null)).toBe(30);
  });

  it('stays where the reader pinned it while entries are added', () => {
    expect(windowStart(500, 120)).toBe(120);
    expect(windowStart(900, 120)).toBe(120);
  });

  it('never starts past the newest entry', () => {
    expect(windowStart(10, 40)).toBe(9);
    expect(windowStart(0, 40)).toBe(0);
  });

  it('steps back a page at a time down to the first entry', () => {
    expect(olderStart(450)).toBe(250);
    expect(olderStart(150)).toBe(0);
  });

  it('opens far enough back to show an entry, with a few before it', () => {
    expect(startShowing(300, 320)).toBe(300);
    expect(startShowing(300, 100)).toBe(80);
    expect(startShowing(300, 5)).toBe(0);
  });
});
