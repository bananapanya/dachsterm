import { describe, expect, it } from 'vitest';
import { pipeShare } from './pipe';

describe('subagent pipe', () => {
  it('grows on a log scale from 5k to 1M, never vanishing once it holds context', () => {
    expect(pipeShare(0)).toBe(0);
    expect(pipeShare(100)).toBe(0.04);
    expect(pipeShare(1_000_000)).toBe(1);
    expect(pipeShare(3_000_000)).toBe(1);
    // 216k on a 1M window was full on the old 200k scale; here it reaches about 70%.
    expect(pipeShare(216_000)).toBeCloseTo(0.71, 2);
    expect(pipeShare(50_000)).toBeLessThan(pipeShare(216_000));
  });
});
