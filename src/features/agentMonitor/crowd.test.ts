import { describe, expect, it } from 'vitest';
import { characterScale, fitAcross, minisBeside, spanNote, spanOf } from './crowd';

describe('a crowded monitor', () => {
  it('shows every session while they fit, whatever is selected', () => {
    expect(spanOf(0, 4, 10, 3)).toEqual({ first: 0, count: 4 });
    expect(spanNote(spanOf(0, 4, 10, 3), 4)).toBe('');
    expect(spanOf(0, 0, 10, 0)).toEqual({ first: 0, count: 0 });
  });

  it('moves only as far as the selected session needs', () => {
    expect(spanOf(0, 24, 10, 9)).toEqual({ first: 0, count: 10 });
    expect(spanOf(0, 24, 10, 10)).toEqual({ first: 1, count: 10 });
    expect(spanOf(5, 24, 10, 8)).toEqual({ first: 5, count: 10 });
    expect(spanOf(5, 24, 10, 2)).toEqual({ first: 2, count: 10 });
    expect(spanOf(0, 24, 10, 23)).toEqual({ first: 14, count: 10 });
    expect(spanNote({ first: 14, count: 10 }, 24)).toBe('15–24 / 24');
  });

  it('stays put for an ended session and closes up when sessions leave', () => {
    expect(spanOf(8, 24, 10, 25)).toEqual({ first: 8, count: 10 });
    expect(spanOf(14, 12, 10, 30)).toEqual({ first: 2, count: 10 });
    expect(spanOf(14, 3, 10, 0)).toEqual({ first: 0, count: 3 });
    expect(fitAcross(3)).toBe(1);
  });

  it('keeps characters full size while they have room, then shrinks them to half', () => {
    expect(characterScale(340, 70, 28)).toBe(1);
    expect(characterScale(100, 70, 28)).toBeCloseTo(100 / 133);
    expect(characterScale(20, 70, 28)).toBe(0.5);
  });

  it('stands as many subagents beside a character as fit, and always one', () => {
    expect(minisBeside(2, 340, 70, 28)).toBe(2);
    expect(minisBeside(20, 340, 70, 28)).toBe(9);
    expect(minisBeside(5, 40, 36, 14)).toBe(1);
    expect(minisBeside(0, 340, 70, 28)).toBe(0);
  });
});
