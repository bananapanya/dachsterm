import { describe, expect, it } from 'vitest';
import {
  adventureView,
  newAdventure,
  nextAdventure,
  retryAdventure,
  stepAdventure,
} from './adventureEngine';
import {
  guardianHazards,
  stepGuardian,
  trails,
  type Guardian,
  type Trail,
} from './adventureGuardian';
import { generateLevel } from './adventureLevels';

const dt = 1 / 120;
function casting(move: Guardian['move'], t: number) {
  const s = newAdventure(42);
  Object.assign(s.boss, {
    x: 4000,
    fromX: 4000,
    targetX: 3850,
    direction: -1,
    move,
    mode: 'cast',
    duration: 3,
    timer: 3 - t,
  });
  return s;
}
describe('guardian encounters', () => {
  it.each(['roots', 'flood', 'quake', 'hail'] as const)(
    '%s warns without damage, hits within its picture and can be dodged',
    (move) => {
      const s = casting(move, 0.15);
      const hazard = guardianHazards(s.boss).find((h) => h.active)!;
      s.x = hazard.x;
      const warning = { ...s, boss: { ...s.boss, mode: 'windup' as const, timer: 0.3 } };
      expect(guardianHazards(warning.boss).every((h) => !h.active)).toBe(true);
      expect(stepAdventure(warning, dt).health).toBe(5);
      expect(stepAdventure(s, dt).health).toBe(4);
      const safe =
        move === 'flood' ? { ...s, x: s.x + 85 } : { ...s, y: hazard.height + 8, grounded: false };
      expect(stepAdventure(safe, dt).health).toBe(5);
    },
  );
  it('sends the second hail shot over a grounded player', () => {
    const s = casting('hail', 0.94);
    const high = guardianHazards(s.boss).find((h) => h.y > 0)!;
    expect(high.active).toBe(true);
    s.x = high.x;
    expect(stepAdventure(s, dt).health).toBe(5);
    expect(stepAdventure({ ...s, y: 75, grounded: false }, dt).health).toBe(4);
  });
  it('locks charge and leap destinations before the player dodges', () => {
    for (const [index, move] of [
      [0, 'charge'],
      [2, 'leap'],
    ] as const) {
      const s = newAdventure(0, index);
      s.x = 3960;
      Object.assign(s.boss, { mode: 'intro', timer: 0 });
      stepGuardian(s, dt);
      expect(s.boss.move).toBe(move);
      const target = s.boss.targetX;
      s.x = 4310;
      for (let i = 0; i < 400 && s.boss.mode !== 'recover'; i++) stepGuardian(s, dt);
      expect(s.boss.mode).toBe('recover');
      expect(s.boss.x).toBe(target);
      expect(s.boss.y).toBe(0);
    }
  });
  it('blocks attacks on armor, opens after a pair of enraged attacks and allows a punish', () => {
    const s = casting('flood', 0.1);
    s.boss.health = s.boss.maxHealth / 2;
    s.boss.timer = dt / 2;
    s.x = s.boss.x - 94;
    let guarded = stepAdventure(s, dt, { direction: 0, bite: true });
    expect(guarded.boss.mode).toBe('windup');
    expect(guarded.boss.followUp).toBe(true);
    expect(guarded.boss.health).toBe(4);
    expect(guarded.effects.map((e) => e.kind)).toContain('guard');
    for (let i = 0; i < 800 && guarded.boss.mode !== 'recover'; i++)
      guarded = stepAdventure(guarded, dt);
    expect(guarded.boss.mode).toBe('recover');
    const open = stepAdventure({ ...guarded, x: guarded.boss.x - 90 }, dt, {
      direction: 1,
      bite: true,
    });
    expect(open.boss.health).toBe(3);
  });
  it('scales warning and recovery windows, and keeps the selected trail on retry and advance', () => {
    const warnings: number[] = [],
      openings: number[] = [];
    for (const trail of Object.keys(trails) as Trail[]) {
      const s = newAdventure(42, 1, trail);
      s.x = 3920;
      for (let i = 0; i < 300 && s.boss.mode !== 'windup'; i++) stepGuardian(s, dt);
      warnings.push(s.boss.duration);
      expect(s.boss.move).toBe('flood');
      for (let i = 0; i < 550 && s.boss.mode !== 'recover'; i++) stepGuardian(s, dt);
      openings.push(s.boss.duration);
      expect(retryAdventure({ ...s, over: true }).boss.health).toBe(trails[trail].health);
      expect(nextAdventure({ ...s, won: true, over: true }).trail).toBe(trail);
    }
    expect(warnings[0]).toBeGreaterThan(warnings[1]);
    expect(warnings[1]).toBeGreaterThan(warnings[2]);
    expect(openings[0]).toBeGreaterThan(openings[1]);
    expect(openings[1]).toBeGreaterThan(openings[2]);
  });
  it('punishes landing on an attacking shell on Challenge and still allows a Stroll bounce', () => {
    for (const trail of ['easy', 'hard'] as const) {
      const s = newAdventure(42, 0, trail);
      s.x = s.boss.x;
      s.y = 69;
      s.grounded = false;
      s.velocity = -400;
      Object.assign(s.boss, {
        mode: 'cast',
        move: 'flood',
        targetX: s.x - 300,
        duration: 1.34,
        timer: 0.9,
      });
      const hit = stepAdventure(s, 0.02);
      expect(hit.health).toBe(trail === 'hard' ? 4 : 5);
      expect(hit.velocity).toBeGreaterThan(0);
      expect(hit.boss.health).toBe(trails[trail].health);
    }
  });
  it('keeps both arena edges on screen during combat, even on narrow boards', () => {
    const s = newAdventure(42);
    const { start, end } = s.level.arena;
    for (const width of [480, 760, 1000]) {
      for (const x of [start, (start + end) / 2, end]) {
        const { camera, zoom } = adventureView({ ...s, x }, width);
        expect((start - camera) * zoom).toBeGreaterThanOrEqual(0);
        expect((end - camera) * zoom).toBeLessThanOrEqual(width);
      }
      expect(adventureView(s, width)).toEqual({ camera: 0, zoom: 1 });
    }
  });
  it('rewards three optional stamps once without farming them on retry', () => {
    for (let index = 0; index < 4; index++)
      for (const seed of [0, 1, 42, 79, 121])
        expect(generateLevel(seed, index).treats.filter((p) => p.stamp)).toHaveLength(3);
    let s = newAdventure(42);
    s.health = 3;
    s.pickups = s.pickups.filter((p) => p.stamp);
    s.enemies = [];
    s.level = { ...s.level, checkpoints: [], vents: [], spikes: [] };
    for (const [i, p] of s.pickups.entries()) {
      s = stepAdventure({ ...s, x: p.x, y: p.y - 32, grounded: false }, dt);
      expect(s.score).toBe((i + 1) * 100);
      expect(s.health).toBe(i === 2 ? 4 : 3);
    }
    const replay = retryAdventure({ ...s, health: 0, over: true });
    expect(stepAdventure({ ...replay, x: s.x, y: s.y }, dt).score).toBe(300);
    expect(nextAdventure({ ...s, won: true }).pickups.every((p) => !p.taken)).toBe(true);
  });
});
