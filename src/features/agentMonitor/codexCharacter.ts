import type { Arm, Frame } from './character';
import { HATS } from './hats';

/**
 * A Codex session's character, so it is not taken for a Claude Code one: a rounded pod narrower
 * than the start screen character, with a dark visor whose two lights are its eyes, an antenna and
 * two thick legs. Its own drawing, after no product's logo. It takes the same frames, hats and
 * moves, in the same 18 by 8 pixels, so the scene places both alike.
 */
const WIDTH = 18;
const HEAD = 3;
const ROWS = HEAD + 5;
const ARM_ROW: Record<Arm, number> = { out: 2, mid: 1, up: 0 };
/** The body's columns on each row from its top: round at the top and the bottom. */
const BODY: readonly [number, number][] = [
  [5, 12],
  [4, 13],
  [4, 13],
  [5, 12],
];

/**
 * The pixels: `#` body, `o` the visor (the eye color), `w` a light in it, `c` the antenna's tip,
 * other letters a hat's colors. Closed eyes are lights off.
 */
export function codexMap(f: Frame): string[] {
  const rows = Array.from({ length: ROWS }, () => Array<string>(WIDTH).fill('.'));
  const put = (r: number, c: number, ch: string) => {
    if (r >= 0 && r < rows.length && c >= 0 && c < WIDTH) rows[r][c] = ch;
  };
  // A pressed-down pod loses its top row and carries everything above it one row lower.
  const top = f.squash ? 1 : 0;
  BODY.forEach(([from, to], r) => {
    if (r < top) return;
    for (let c = from; c <= to; c++) put(HEAD + r, c, '#');
  });
  put(HEAD - 1 + top, 8, '#');
  put(HEAD - 1 + top, 9, '#');
  put(HEAD - 2 + top, 8, 'c');
  put(HEAD - 2 + top, 9, 'c');
  for (let c = 5; c <= 12; c++) put(HEAD + 1, c, 'o');
  if (f.eyes === 'open') {
    put(HEAD + 1, 7 + f.eyeDx, 'w');
    put(HEAD + 1, 10 + f.eyeDx, 'w');
  }
  /** `side` -1 is the left arm; a raised one goes up and out, as in `\o/`. */
  const arm = (level: Arm, side: -1 | 1) => {
    const at = (offset: number) => (side < 0 ? 3 - offset : 14 + offset);
    if (level === 'up' && !f.squash) {
      put(HEAD + 1, at(0), '#');
      put(HEAD, at(1), '#');
      put(HEAD - 1, at(2), '#');
      return;
    }
    const row = level === 'up' ? 1 : ARM_ROW[level];
    put(HEAD + row, at(0), '#');
    put(HEAD + row, at(1), '#');
  };
  arm(f.left, -1);
  arm(f.right, 1);
  for (const c of f.legs === 'stand' ? [6, 7, 10, 11] : [5, 6, 11, 12]) put(HEAD + 4, c, '#');
  const hat = HATS[f.accessory % HATS.length];
  hat.forEach((line, r) => {
    const row = r < HEAD && f.squash ? r + 1 : r;
    [...line].forEach((ch, c) => ch !== '.' && put(row, c, ch));
  });
  return rows.map((r) => r.join(''));
}

/** Rows above the pod its antenna or its hat takes. */
export function codexHeadroom(accessory: number) {
  const hat = HATS[accessory % HATS.length];
  const first = hat.findIndex((line) => /[^.]/.test(line));
  return first < 0 || first >= HEAD - 1 ? 2 : HEAD - first;
}
