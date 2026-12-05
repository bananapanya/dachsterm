import { describe, expect, it } from 'vitest';
import { paneAttention } from './attentionState';

describe('pane attention', () => {
  it('outlines a pane only when the user is wanted', () => {
    expect(paneAttention(null)).toBeNull();
    expect(paneAttention({ state: 'working' })).toBeNull();
    expect(paneAttention({ state: 'blocked' })).toBe('blocked');
    expect(paneAttention({ state: 'done' })).toBe('done');
    expect(paneAttention({ state: 'error' })).toBe('error');
  });
});
