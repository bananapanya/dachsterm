import { describe, expect, it } from 'vitest';
import {
  continueChase,
  newChase,
  opposite,
  position,
  steerChase,
  stepChase,
  type Chase,
} from './chase';
import { distances, mazes } from './mazes';

function run(s: Chase, frames: number) {
  for (let f = 0; f < frames; f++) s = stepChase(s, 1 / 60);
  return s;
}
describe('coastal walk', () => {
  it.each(mazes)('connects every treat, spawn and passage in $district', (maze) => {
    const cost = distances(maze, maze.start);
    expect(distances(maze, maze.start)).toBe(cost);
    expect(maze.bones.size).toBeGreaterThanOrEqual(2);
    expect(maze.dens.length).toBeGreaterThanOrEqual(2);
    expect(maze.exits.length).toBe(maze.width * maze.height);
    for (const i of [...maze.treats, ...maze.dens, ...maze.corners])
      expect(cost[i]).toBeGreaterThan(0);
    for (const [i, exits] of maze.exits.entries()) {
      if (!exits.length) continue;
      expect(exits.length).toBeGreaterThan(1);
      for (const exit of exits)
        expect(maze.exits[exit.to]).toContainEqual({ direction: opposite[exit.direction], to: i });
    }
  });
  it('buffers a corner before arrival and reverses mid-lane without collecting the unvisited treat', () => {
    const start = newChase();
    const s = run(start, 4);
    const reversed = steerChase(s, 'left');
    expect(position(reversed.dog, mazes[0].width).x).toBeCloseTo(position(s.dog, mazes[0].width).x);
    expect(run(reversed, 1).score).toBe(0);
    const junction = { ...start.dog, cell: start.dog.cell - 1, to: start.dog.cell, progress: 0.9 };
    const turned = run(steerChase({ ...start, dog: junction }, 'up'), 3);
    expect(turned.dog.direction).toBe('up');
    expect(turned.dog.cell).toBe(start.dog.cell);
  });
  it('emerges at the other mouth of a passage and collects its treat', () => {
    let s = newChase(1);
    const maze = mazes[1],
      cell = maze.exits.findIndex((exits, i) => i % maze.width === 0 && exits.length > 0);
    s = run(steerChase({ ...s, dog: { ...s.dog, cell, to: cell } }, 'left'), 12);
    expect(s.dog.cell).toBe(cell + maze.width - 1);
    expect(s.remaining.has(s.dog.cell)).toBe(false);
  });
  it('resolves a golden bone before contact, pays a tag combo and keeps resting cats harmless', () => {
    let s = newChase();
    const maze = mazes[0],
      bone = [...maze.bones][0];
    const from = maze.exits[bone].find((e) => e.direction === 'right')!.to;
    s = {
      ...s,
      dog: { cell: from, to: bone, direction: 'left', progress: 0.99 },
      steer: 'left',
      grace: 0,
      cats: s.cats.map((c) => ({ ...c, cell: bone, to: bone, wait: 0 })),
    };
    s = run(s, 1);
    expect(s.power).toBeGreaterThan(6);
    expect([s.score, s.tags, s.lives]).toEqual([650, 2, 3]);
    expect(s.cats.every((c) => c.wait > s.power)).toBe(true);
    expect(run(s, 60).power).toBeLessThan(s.power);
  });
  it('retains treats and score after contact and ends the walk on the last life', () => {
    const s = run(newChase(), 15);
    const cat = { ...s.dog, wait: 0 };
    const caught = run({ ...s, cats: [cat], grace: 0 }, 1);
    expect(caught.phase).toBe('caught');
    expect(run(caught, 20)).toBe(caught);
    const resumed = continueChase(caught);
    expect(resumed.remaining).toBe(caught.remaining);
    expect([resumed.lives, resumed.score, resumed.dog.cell]).toEqual([
      2,
      caught.score,
      mazes[0].start,
    ]);
    expect(run({ ...s, cats: [cat], lives: 1, grace: 0 }, 1).phase).toBe('lost');
  });
  it('awards the last treat and stage bonus once and carries the run through the finale', () => {
    let s = { ...newChase(), lives: 1 };
    for (const [index, maze] of mazes.entries()) {
      const target = maze.exits[s.dog.cell].find((e) => e.direction === 'right')!.to;
      s = run({ ...s, remaining: new Set([target]) }, 12);
      expect(s.phase).toBe(index === mazes.length - 1 ? 'won' : 'clear');
      expect(s.score).toBe(310 * (index + 1));
      expect(run(s, 50)).toBe(s);
      s = continueChase(s);
    }
    expect(s.lives).toBe(3);
    expect(s.stage).toBe(4);
  });
});
