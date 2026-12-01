import { describe, expect, it, vi } from 'vitest';
import { forgetLine, hasLineRequest, onLineRequest, requestLine, takeLine } from './lineRequests';

describe('line requests', () => {
  it('wait for the tab, which takes the latest once', () => {
    requestLine('t1', 10);
    requestLine('t1', 250);
    expect(hasLineRequest('t1')).toBe(true);
    expect(takeLine('t1')).toBe(250);
    expect(takeLine('t1')).toBeUndefined();
    // No line 0 or fractions: lines count from 1.
    requestLine('t1', 0);
    requestLine('t1', 2.5);
    expect(hasLineRequest('t1')).toBe(false);
  });

  it("call the tab's listener, which no longer hears once it has gone", () => {
    const listener = vi.fn();
    const stop = onLineRequest('t2', listener);
    requestLine('t2', 3);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    requestLine('t2', 4);
    expect(listener).toHaveBeenCalledTimes(1);
    forgetLine('t2');
    expect(hasLineRequest('t2')).toBe(false);
  });
});
