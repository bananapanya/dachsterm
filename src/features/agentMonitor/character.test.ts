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
import { codexHeadroom, codexMap } from './codexCharacter';
import { HATS, MINI_HATS, miniHatOf, miniMap } from './hats';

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
    const sleeping = characterMap({ ...plain, squash: true, eyes: 'closed', accessory: 5 });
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

  it('wears hats and shades over the start screen character, never changing its body', () => {
    const [shades, cap, , , , , , capShades] = [2, 3, 4, 5, 6, 7, 8, 9].map((n) =>
      characterMap({ ...plain, accessory: personalityOf(n, 'k').accessory }),
    );
    expect(shades[4]).toBe('...#kwkkkkkkwk#...');
    expect(shades[5]).toBe('.####kk####kk####.');
    expect(cap.slice(1, 3)).toEqual(['.....bbbbbbb......', '....bbbbbbbbbbbb..']);
    expect(capShades[4]).toBe(shades[4]);
    // Whatever it wears, the body's outline, its arms and its legs stay where they were.
    const body = (map: string[]) => map.slice(3).map((row) => row.replace(/[^.]/g, '#'));
    const bare = body(characterMap(plain));
    for (let n = 1; n <= 10; n++) {
      const worn = body(characterMap({ ...plain, accessory: personalityOf(n, 'k').accessory }));
      // Headphones' cups sit beside the head, outside the outline.
      worn.forEach((row, r) =>
        [...bare[r]].forEach((ch, c) => ch === '#' && expect(row[c]).toBe('#')),
      );
    }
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
    expect(miniMap(1, true)[3]).toBe('..kwkkwk..');
    expect(miniMap(1, true)[5]).toBe('...#..#...');
    expect(miniHatOf('Explore')).toBe(miniHatOf('Explore'));
    const kinds = ['Explore', 'Plan', 'general-purpose', 'code-reviewer', 'a1', 'b2', 'c3', 'd4'];
    expect(new Set(kinds.map(miniHatOf)).size).toBeGreaterThan(3);
    for (const k of kinds) expect(miniHatOf(k)).toBeLessThan(MINI_HATS.length);
  });
});

describe("a Codex session's character", () => {
  it('is its own shape in the same frame size', () => {
    const map = codexMap(plain);
    const claude = characterMap(plain);
    expect(map).toHaveLength(claude.length);
    expect(map.every((row) => row.length === 18)).toBe(true);
    expect(map).not.toEqual(claude);
    // An antenna, a visor with two lights for eyes, a round pod and two legs.
    expect(map.slice(1)).toEqual([
      '........cc........',
      '........##........',
      '.....########.....',
      '....#oowoowoo#....',
      '..##############..',
      '.....########.....',
      '......##..##......',
    ]);
  });

  it('closes its eyes, looks aside, raises its arms and steps', () => {
    expect(codexMap({ ...plain, eyes: 'closed' })[4]).not.toContain('w');
    expect(codexMap({ ...plain, eyeDx: 1 })[4].indexOf('w')).toBe(
      codexMap(plain)[4].indexOf('w') + 1,
    );
    const up = codexMap({ ...plain, left: 'up', right: 'up' });
    expect(up[2][1]).toBe('#');
    expect(up[2][16]).toBe('#');
    expect(codexMap({ ...plain, legs: 'step' })[7]).not.toEqual(codexMap(plain)[7]);
    // Pressed down, the antenna stays on the pod.
    const squashed = codexMap({ ...plain, squash: true });
    expect(squashed[2]).toBe('........cc........');
    expect(squashed[3]).toBe('........##........');
  });

  it('wears every hat and keeps room over it', () => {
    HATS.forEach((_, accessory) => {
      const map = codexMap({ ...plain, accessory });
      expect(map).toHaveLength(8);
      expect(codexHeadroom(accessory)).toBeGreaterThanOrEqual(2);
      expect(codexHeadroom(accessory)).toBeLessThanOrEqual(3);
    });
  });
});
