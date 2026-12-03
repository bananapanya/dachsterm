import { describe, expect, it } from 'vitest';
import {
  characterMap,
  motionOf,
  newMood,
  personalityOf,
  react,
  type Frame,
  type Personality,
} from './character';
import { MINI_HATS, miniHatOf, miniMap } from './hats';

const plain: Frame = {
  eyes: 'open',
  eyeDx: 0,
  left: 'out',
  right: 'out',
  legs: 'stand',
  squash: false,
  accessory: 0,
};
const calm: Personality = { accessory: 0, quirk: 'look', tempo: 1, blink: 100, phase: 0 };

describe('the character', () => {
  it('is the start screen character, with black eyes', () => {
    // ` ▐▛███▜▌` / `▝▜█████▛▘` / `  ▘▘ ▝▝`, two pixels a cell across and down.
    expect(characterMap(plain).slice(3)).toEqual([
      '...############...',
      '...##o######o##...',
      '.################.',
      '...############...',
      '....#.#....#.#....',
    ]);
  });

  it('raises its hands above its head, presses down and looks aside', () => {
    const up = characterMap({ ...plain, left: 'up', right: 'up' });
    expect(up.slice(2, 5)).toEqual([
      '#................#',
      '.#.############.#.',
      '..###o######o###..',
    ]);
    const sleeping = characterMap({ ...plain, squash: true, eyes: 'closed', accessory: 6 });
    expect(sleeping[3]).toBe('......cccccc......');
    expect(sleeping[4]).toBe('...##-######-##...');
    expect(characterMap({ ...plain, eyeDx: -1 })[4]).toBe('...#o######o###...');
  });

  it('gives sessions on screen together different hats and keeps each one its own', () => {
    const hats = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => personalityOf(n, 'local/a').accessory);
    expect(new Set(hats).size).toBe(10);
    expect(personalityOf(3, 'ssh:1/x')).toEqual(personalityOf(3, 'ssh:1/x'));
    const looks = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => personalityOf(1, `local/${k}`));
    expect(new Set(looks.map((l) => l.tempo)).size).toBeGreaterThan(1);
    for (const l of looks) expect(l.tempo).toBeGreaterThanOrEqual(0.8);
  });

  it('cheers when a turn ends and shakes at a new error', () => {
    const mood = newMood(0);
    react(mood, calm, 'bash', 0, 5, () => 0);
    react(mood, calm, 'idle', 0, 6, () => 0);
    const cheer = motionOf(calm, mood, 'idle', 6.2, false);
    expect(cheer.frame.left).toBe('up');
    expect(cheer.dy).toBeLessThan(0);
    react(mood, calm, 'idle', 1, 9, () => 0);
    const shake = motionOf(calm, mood, 'idle', 9.1, false);
    expect(shake.dx).not.toBe(0);
    expect(shake.frame.eyes).toBe('closed');
    // A session first seen with errors already counted does not shake.
    const seen = newMood(0);
    react(seen, calm, 'idle', 4, 0, () => 0);
    expect(motionOf(calm, seen, 'idle', 3, false).dx).toBe(0);
  });

  it('waves at a permission prompt, types with alternating hands and sleeps pressed down', () => {
    const mood = newMood(-10);
    const wait = motionOf(calm, mood, 'wait', 0.3, false);
    expect(wait.frame.left).toBe('up');
    const typing = [0, 1 / 6].map((t) => motionOf(calm, mood, 'bash', t, false).frame);
    expect(typing[0].left).not.toBe(typing[1].left);
    expect(typing[0].left).not.toBe(typing[0].right);
    const sleep = motionOf(calm, mood, 'sleep', 0, false).frame;
    expect(sleep.squash && sleep.eyes === 'closed').toBe(true);
  });

  it('wears sunglasses, rabbit ears and puppy ears', () => {
    const [glasses, , rabbit, puppy] = [2, 3, 4, 5].map((n) =>
      characterMap({ ...plain, accessory: personalityOf(n, 'k').accessory }),
    );
    expect(glasses[4]).toBe('...#ocooooocoo#...');
    expect(rabbit.slice(0, 3)).toEqual([
      '.....##....##.....',
      '.....#p....p#.....',
      '.....##....##.....',
    ]);
    expect(rabbit[5]).toBe('.#######pp#######.');
    expect(puppy[4]).toBe('..d##o######o##d..');
    expect(puppy[5]).toBe('.#######oo#######.');
    expect(puppy[6]).toBe('...######p#####...');
  });

  it('dresses subagents by their type', () => {
    expect(miniMap(0, false)).toEqual([
      '..........',
      '..........',
      '..######..',
      '..#o##o#..',
      '.########.',
      '..#....#..',
    ]);
    expect(miniMap(3, true)[0]).toBe('...#..#...');
    expect(miniMap(3, true)[5]).toBe('...#..#...');
    expect(miniHatOf('Explore')).toBe(miniHatOf('Explore'));
    const kinds = ['Explore', 'Plan', 'general-purpose', 'code-reviewer', 'a1', 'b2', 'c3', 'd4'];
    expect(new Set(kinds.map(miniHatOf)).size).toBeGreaterThan(3);
    for (const k of kinds) expect(miniHatOf(k)).toBeLessThan(MINI_HATS.length);
  });
});
