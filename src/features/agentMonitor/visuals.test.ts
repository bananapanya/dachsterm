import { describe, expect, it } from 'vitest';
import { Odometer } from './odometer';
import { isNight, weatherOf } from './sky';

describe('the sky', () => {
  it('follows the five-hour limit', () => {
    expect(weatherOf(null, false)).toBe('clear');
    expect(weatherOf(49, false)).toBe('clear');
    expect(weatherOf(50, false)).toBe('cloudy');
    expect(weatherOf(80, false)).toBe('rain');
    expect(weatherOf(95, false)).toBe('storm');
    expect(weatherOf(10, true)).toBe('storm');
  });

  it('is night from seven in the evening to six in the morning', () => {
    const at = (hour: number) => new Date(2026, 11, 4, hour, 30).getTime();
    expect([5, 6, 18, 19, 23].map((h) => isNight(at(h)))).toEqual([true, false, false, true, true]);
  });
});

describe('the output odometer', () => {
  it('climbs toward the count and rolls the digits that change', () => {
    const meter = new Odometer();
    meter.step(1000, 1 / 30, 0);
    expect(meter.text).toBe('1.0k');
    meter.step(2000, 1 / 30, 1 / 30);
    expect(meter.shown).toBeGreaterThan(1000);
    expect(meter.shown).toBeLessThan(2000);
    expect(meter.progress(1 / 30)).toBe(0);
    expect(meter.progress(1)).toBe(1);
    for (let i = 2; i < 200; i++) meter.step(2000, 1 / 30, i / 30);
    expect(meter.text).toBe('2.0k');
  });

  it('shows the count at once without time and when it drops', () => {
    const meter = new Odometer();
    meter.step(5000, 1 / 30, 0);
    meter.step(9000, 0, 1);
    expect(meter.text).toBe('9.0k');
    meter.step(100, 1 / 30, 2);
    expect(meter.text).toBe('100');
  });
});
