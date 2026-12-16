import { describe, expect, it } from 'vitest';
import { DotLayer } from './dotLayer';

const layer = (width = 9, height = 9) => {
  const dots = new DotLayer();
  dots.begin(width, height);
  return dots;
};
const at = (dots: DotLayer, x: number, y: number) => [
  ...dots.pixels.subarray((y * dots.width + x) * 4, (y * dots.width + x) * 4 + 4),
];
const alphas = (dots: DotLayer) =>
  Array.from({ length: dots.width * dots.height }, (_, i) => dots.pixels[i * 4 + 3]);

describe('the dot layer', () => {
  it('paints a round dot of about its area, the same on every side', () => {
    const dots = layer();
    dots.dot(4.5, 4.5, 2, [10, 200, 30], 1);
    expect(at(dots, 4, 4)).toEqual([10, 200, 30, 255]);
    expect(at(dots, 0, 0)[3]).toBe(0);
    // Both sides of the middle cover the same, give or take the step a center is rounded to.
    expect(Math.abs(at(dots, 2, 4)[3] - at(dots, 6, 4)[3])).toBeLessThan(48);
    const area = alphas(dots).reduce((a, v) => a + v / 255, 0);
    expect(area).toBeGreaterThan(Math.PI * 4 * 0.9);
    expect(area).toBeLessThan(Math.PI * 4 * 1.1);
  });

  it('blends a see-through dot over another and cuts holes', () => {
    const dots = layer();
    dots.dot(4.5, 4.5, 2, [0, 0, 0], 1);
    dots.dot(4.5, 4.5, 2, [200, 100, 0], 0.5);
    const [r, g, b, a] = at(dots, 4, 4);
    expect([r, g, b].map((v) => Math.round(v / 10))).toEqual([10, 5, 0]);
    expect(a).toBe(255);
    dots.cut(4.5, 4.5, 2);
    expect(at(dots, 4, 4)[3]).toBe(0);
    dots.dot(4.5, 4.5, 2, [200, 100, 0], 0.5);
    expect(at(dots, 4, 4).slice(0, 3)).toEqual([200, 100, 0]);
  });

  it('drops what lies outside and starts empty each time', () => {
    const dots = layer(6, 4);
    expect(() => {
      dots.dot(-3, 2, 1.5, [1, 2, 3], 1);
      dots.dot(5.9, 3.9, 1.5, [1, 2, 3], 1);
      dots.dot(50, 50, 1.5, [1, 2, 3], 1);
    }).not.toThrow();
    // Nothing wraps around to the row's other end.
    expect(at(dots, 0, 3)[3]).toBe(0);
    expect(at(dots, 5, 3)[3]).toBeGreaterThan(0);
    dots.begin(6, 4);
    expect(alphas(dots).every((v) => v === 0)).toBe(true);
  });
});
