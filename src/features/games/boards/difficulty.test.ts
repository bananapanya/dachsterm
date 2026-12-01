import { expect, it, vi } from 'vitest';
import { pickMove } from './difficulty';

it('draws only from legal moves on easy without ranking the board', () => {
  const random = vi.spyOn(Math, 'random');
  const score = vi.fn(() => 1);
  try {
    random.mockReturnValue(0);
    expect(pickMove([19, 26, 44], 'easy', score)).toBe(19);
    random.mockReturnValue(0.999);
    expect(pickMove([19, 26, 44], 'easy', score)).toBe(44);
    expect(pickMove([], 'easy', score)).toBeUndefined();
    expect(score).not.toHaveBeenCalled();
  } finally {
    random.mockRestore();
  }
});
