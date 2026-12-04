import { describe, expect, it } from 'vitest';
import { emberRate, glowOf, nextOutRate, stepEmbers, type Ember } from './embers';

describe('tank embers', () => {
  it('smooths the output rate over readings and halves it on silence', () => {
    expect(nextOutRate(0, 400, 2)).toBe(100);
    expect(nextOutRate(100, 0, 2)).toBe(50);
    expect(nextOutRate(100, 400, 2)).toBe(150);
    expect(nextOutRate(40, 400, 0)).toBe(20);
    expect(nextOutRate(40, -10, 2)).toBe(20);
  });

  it('lets out three embers a second while working, more with output, never over 16', () => {
    expect(emberRate(0, false)).toBe(0);
    expect(emberRate(5, false)).toBe(0);
    expect(emberRate(0, true)).toBe(3);
    expect(emberRate(50, true)).toBe(8);
    expect(emberRate(50, false)).toBe(5);
    expect(emberRate(5000, true)).toBe(16);
  });

  it('fades the start flash in half a second', () => {
    expect(glowOf(3, -1)).toBe(0);
    expect(glowOf(3, 3)).toBe(1);
    expect(glowOf(3.25, 3)).toBeCloseTo(0.5);
    expect(glowOf(4, 3)).toBe(0);
  });

  it('lets embers out of the surface at the rate and drops them past the top', () => {
    const random = () => 0.5;
    let embers: Ember[] = [];
    let owed = 0;
    let made = 0;
    // Two seconds in steps a binary fraction can hold exactly, at four embers a second.
    for (let k = 0; k < 64; k++) {
      const before = embers.length;
      const step = stepEmbers(embers, owed, 1 / 32, 0.4, 4, random);
      made += step.embers.filter((e) => e.h === 0.4).length;
      expect(step.embers.length).toBeGreaterThanOrEqual(before - 1);
      ({ embers, owed } = step);
    }
    expect(made).toBe(8);
    for (const e of embers) {
      expect(e.u).toBeGreaterThanOrEqual(0);
      expect(e.u).toBeLessThanOrEqual(1);
      expect(e.h).toBeGreaterThanOrEqual(0.4);
      expect(e.h).toBeLessThanOrEqual(1.05);
    }
    // Four seconds later, with nothing new let out, every ember has left the tube.
    for (let k = 0; k < 200; k++)
      ({ embers, owed } = stepEmbers(embers, owed, 0.02, 0.4, 0, random));
    expect(embers).toEqual([]);
    expect(owed).toBe(0);
  });
});
