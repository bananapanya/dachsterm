import { describe, expect, it } from 'vitest';
import {
  DACHS_HEIGHT,
  newSnack,
  stepSnack,
  dashSnack,
  snackMotion,
  resizeSnack,
  type Treat,
} from './dachsEngines';
const idle = { direction: 0, target: null };
const treat = (id: number, kind: Treat['kind']): Treat => ({
  id,
  kind,
  x: 300,
  y: DACHS_HEIGHT - 78,
  speed: 120,
});

describe('닥스의 간식 타임', () => {
  it('awards bone/star scores and only one damage during the shield window', () => {
    const original = {
      ...newSnack(),
      items: [treat(1, 'bone'), treat(2, 'star'), treat(3, 'onion'), treat(4, 'onion')],
    };
    const next = stepSnack(original, 0.02, 600, idle);
    expect(next.score).toBe(40);
    expect(next.lives).toBe(2);
    expect(next.items).toHaveLength(0);
    expect(original.items[0].y).toBe(DACHS_HEIGHT - 78);
    expect(
      stepSnack({ ...next, shield: 0, lives: 1, items: [treat(5, 'onion')] }, 0.02, 600, idle).over,
    ).toBe(true);
  });
  it('ends at 45 seconds and freezes the completed round', () => {
    const next = stepSnack({ ...newSnack(), elapsed: 44.99 }, 0.02, 600, idle);
    expect(next.elapsed).toBe(45);
    expect(next.over).toBe(true);
    expect(stepSnack(next, 0.05, 600, { direction: 1, target: null })).toBe(next);
  });
  it('keeps movement inside narrow boards and does not penalize missed food', () => {
    let s = { ...newSnack(300), items: [{ ...treat(1, 'bone'), x: 20, y: 324 }] };
    for (let i = 0; i < 50; i++)
      s = stepSnack(s, 0.02, 300, { direction: 1, target: null }, () => 0.5);
    expect(s.x).toBe(256);
    expect(s.score).toBe(0);
    expect(s.lives).toBe(3);
    s = stepSnack(s, 0.05, 300, { direction: 0, target: -100 });
    expect(s.x).toBeLessThan(256);
    expect(s.x).toBeGreaterThanOrEqual(44);
  });
  it('accelerates, reverses, brakes and keeps the last facing direction', () => {
    let s = stepSnack(newSnack(900), 0.05, 900, { direction: 1, target: null });
    expect(s.velocity).toBeGreaterThan(0);
    expect(s.velocity).toBeLessThan(410);
    expect(snackMotion(s)).toBe('run');
    for (let i = 0; i < 10; i++) s = stepSnack(s, 0.05, 900, { direction: -1, target: null });
    expect(s.facing).toBe(-1);
    for (let i = 0; i < 4; i++) s = stepSnack(s, 0.05, 900, idle);
    expect(s.velocity).toBe(0);
    expect(s.facing).toBe(-1);
    expect(snackMotion(s)).toBe('idle');
  });
  it('counts catches, expires effects and resets streak on a miss', () => {
    let s = stepSnack({ ...newSnack(), items: [treat(10, 'bone')] }, 0.02, 600, idle);
    expect(snackMotion(s)).toBe('eat');
    s = stepSnack({ ...s, items: [treat(11, 'star')] }, 0.02, 600, idle);
    expect(snackMotion(s)).toBe('jump');
    expect([s.score, s.caught, s.stars, s.combo, s.bestCombo]).toEqual([40, 2, 1, 2, 2]);
    expect(s.effects).toHaveLength(2);
    s = stepSnack({ ...s, items: [{ ...treat(12, 'bone'), x: 50 }] }, 0.02, 600, idle);
    expect([s.score, s.combo, s.bestCombo, s.lives]).toEqual([40, 0, 2, 3]);
    for (let i = 0; i < 8; i++) s = stepSnack(s, 0.1, 600, idle);
    expect(s.effects).toHaveLength(0);
    expect(snackMotion(s)).toBe('idle');
  });
  it('awards each third catch once, including stars, and starts a new streak after a miss or damage', () => {
    let s = newSnack();
    let id = 0;
    const catchItem = (kind: Treat['kind'], x = 300) => {
      s = stepSnack({ ...s, items: [{ ...treat(id++, kind), x }] }, 0.02, 600, idle);
    };
    for (const kind of ['star', 'bone', 'star', 'bone', 'star', 'bone'] as const) catchItem(kind);
    expect(s.effects.map((effect) => effect.points)).toEqual([30, 10, 50, 10, 70, 30]);
    expect([s.combo, s.bestCombo, s.score, s.bonusPoints, s.orderPoints]).toEqual([
      6, 6, 200, 40, 40,
    ]);
    catchItem('bone');
    catchItem('star', 50);
    expect(s.combo).toBe(0);
    catchItem('bone');
    catchItem('onion');
    expect(s.combo).toBe(0);
    catchItem('star');
    catchItem('star');
    expect([s.combo, s.bestCombo, s.score, s.bonusPoints]).toEqual([2, 7, 280, 40]);
  });
  it('replays a multi-step frame without modifying the previous items or effects', () => {
    const initial = stepSnack({ ...newSnack(), items: [treat(1, 'bone')] }, 0.02, 600, idle);
    initial.items.push({ ...treat(2, 'star'), y: 0 });
    const snapshot = structuredClone(initial);
    const next = stepSnack(initial, 0.1, 600, idle);
    expect(initial).toEqual(snapshot);
    expect(next.items[0].y).toBeGreaterThan(initial.items[0].y);
    expect(next.effects[0].life).toBeLessThan(initial.effects[0].life);
    expect(stepSnack(initial, 0.1, 600, idle)).toEqual(next);
  });
  it('keeps only the newest 12 catch effects and removes them after their lifetime', () => {
    const items = Array.from({ length: 20 }, (_, id) => treat(id, 'bone'));
    let s = stepSnack({ ...newSnack(), items }, 0.02, 600, idle);
    expect(s.effects.map((effect) => effect.id)).toEqual(items.slice(-12).map((item) => item.id));
    expect(s.items).toHaveLength(0);
    for (let i = 0; i < 8; i++) s = stepSnack(s, 0.1, 600, idle);
    expect(s.effects).toHaveLength(0);
  });
  it('keeps hurt visible for simultaneous catches and respects the shield duration', () => {
    let s = stepSnack(
      { ...newSnack(), items: [treat(10, 'onion'), treat(11, 'bone')] },
      0.02,
      600,
      idle,
    );
    expect(snackMotion(s)).toBe('hurt');
    expect(s.lives).toBe(2);
    for (let i = 0; i < 10; i++)
      s = stepSnack({ ...s, items: [treat(i + 20, 'onion')] }, 0.1, 600, idle);
    expect(s.lives).toBe(2);
    s = stepSnack({ ...s, items: [] }, 0.1, 600, idle);
    s = stepSnack({ ...s, items: [treat(40, 'onion')] }, 0.02, 600, idle);
    expect(s.lives).toBe(1);
  });
  it('preserves falling items, records and the relative player location on resize', () => {
    const s = { ...newSnack(), score: 50, items: [treat(1, 'bone')] };
    const next = resizeSnack(s, 600, 360);
    expect(next.x).toBe(180);
    expect(next.items[0].x).toBe(180);
    expect(next.items[0].y).toBe(s.items[0].y);
    expect(next.score).toBe(50);
    expect(s.x).toBe(300);
  });
  it('awards all three orders once, counting only stars in the orchard and a fresh streak on the trail', () => {
    let s = newSnack();
    const take = (kind: Treat['kind'], x = 300) => {
      s = stepSnack({ ...s, spawn: 1, items: [{ ...treat(1, kind), x }] }, 0.02, 600, idle);
    };
    for (let i = 0; i < 6; i++) take('bone');
    expect([s.orderProgress, s.stamps, s.orderPoints]).toEqual([5, 1, 40]);
    s.elapsed = 15;
    take('bone');
    expect([s.course, s.orderProgress]).toEqual([1, 0]);
    take('star');
    take('bone', 44);
    take('star');
    expect([s.orderProgress, s.stamps, s.orderPoints]).toEqual([2, 2, 100]);
    s.elapsed = 30;
    take('star');
    take('bone', 44);
    expect(s.orderProgress).toBe(0);
    take('bone');
    take('onion');
    expect(s.orderProgress).toBe(0);
    for (let i = 0; i < 5; i++) take('bone');
    expect([s.orderProgress, s.stamps, s.orderPoints]).toEqual([4, 3, 180]);
    expect(s.score).toBe((s.caught - s.stars) * 10 + s.stars * 30 + s.bonusPoints + s.orderPoints);
  });

  it('dashes toward held movement or the pointer, respects cooldown and stops at the wall', () => {
    let s = dashSnack(newSnack(), { direction: 0, target: 60 });
    expect(s.facing).toBe(-1);
    expect(dashSnack(s, { direction: 1, target: null })).toBe(s);
    s = stepSnack(s, 0.1, 600, idle);
    expect(s.x).toBeCloseTo(218, 5);
    for (let i = 0; i < 22; i++) s = stepSnack(s, 0.1, 600, idle, () => 0.5);
    expect(s.dashCooldown).toBe(0);
    s = dashSnack({ ...s, x: 550 }, { direction: 1, target: null });
    s = stepSnack(s, 0.1, 600, idle);
    expect([s.x, s.velocity, s.dashTime]).toEqual([556, 0, 0]);
    const over = { ...s, dashCooldown: 0, over: true };
    expect(dashSnack(over, idle)).toBe(over);
  });

  it('drops side-by-side orchard choices and a readable five-lane trail in both board sizes', () => {
    for (const width of [360, 900]) {
      let s = stepSnack(
        { ...newSnack(width), elapsed: 15, spawn: 0 },
        0.02,
        width,
        idle,
        () => 0.5,
      );
      expect(s.items.map((item) => item.kind)).toEqual(['star', 'onion']);
      expect(s.items[0].y).toBe(s.items[1].y);
      expect(Math.abs(s.items[0].x - s.items[1].x)).toBeGreaterThan(78);
      s.elapsed = 30;
      const xs: number[] = [];
      for (let beat = 0; beat < 9; beat++) {
        s = stepSnack({ ...s, spawn: 0, items: [] }, 0.02, width, idle, () => 0.5);
        xs.push(s.items[0].x);
        expect(s.items.map((item) => item.kind)).toEqual(
          beat % 4 === 0 ? ['star', 'onion'] : ['bone'],
        );
      }
      expect(new Set(xs).size).toBe(5);
      expect(xs.slice(0, 5)).toEqual([...xs.slice(4)].reverse());
      expect(xs[0]).toBeLessThan(xs[1]);
      expect(xs.every((x) => x >= 44 && x <= width - 44)).toBe(true);
    }
  });

  it('can finish all three orders by following falling treats on both narrow and wide boards', () => {
    for (const width of [360, 900]) {
      let s = newSnack(width);
      let peakItems = 0;
      let peakEffects = 0;
      while (!s.over) {
        const next = s.items.find((item) => item.kind !== 'onion' && item.y < DACHS_HEIGHT - 77);
        s = stepSnack(s, 1 / 30, width, { direction: 0, target: next?.x ?? null }, () => 0.5);
        peakItems = Math.max(peakItems, s.items.length);
        peakEffects = Math.max(peakEffects, s.effects.length);
      }
      expect([s.elapsed, s.stamps, s.orderPoints]).toEqual([45, 3, 180]);
      expect(peakItems).toBeLessThanOrEqual(12);
      expect(peakEffects).toBeLessThanOrEqual(12);
    }
  });

  it('gives the same movement and catches at 30 and 120 Hz', () => {
    const simulate = (hz: number) => {
      let s = newSnack(900);
      for (let i = 0; i < hz * 5; i++)
        s = stepSnack(
          s,
          1 / hz,
          900,
          { direction: i < hz / 2 ? 1 : 0, target: i < hz / 2 ? null : 450 },
          () => 0.5,
        );
      return s;
    };
    const slow = simulate(30),
      fast = simulate(120);
    expect(slow.x).toBeCloseTo(fast.x, 5);
    expect(slow.score).toBeGreaterThan(0);
    expect(slow.score).toBe(fast.score);
    expect(slow.combo).toBe(fast.combo);
  });
});
