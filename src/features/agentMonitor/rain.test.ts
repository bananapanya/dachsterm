import { describe, expect, it } from 'vitest';
import { stream } from './rain';

describe('the falling code', () => {
  it('falls down each column and faster when the session is busy', () => {
    const fall = (activity: number) => {
      const a = stream(3, 97, 10, 20, activity, 6);
      const b = stream(3, 97, 10.05, 20, activity, 6);
      return a.pass === b.pass ? b.head - a.head : null;
    };
    expect(fall(0)).toBeGreaterThan(0);
    expect(fall(2)!).toBeGreaterThan(fall(0)! * 3);
  });

  it('starts every pass above the top and passes below the bottom before the next', () => {
    for (let t = 0; t < 30; t += 0.37) {
      const s = stream(5, 11, t, 20, 1, 6);
      expect(s.head).toBeGreaterThanOrEqual(0);
      expect(s.head).toBeLessThan(20 + 6 + 20 * 1.3);
    }
  });
});
