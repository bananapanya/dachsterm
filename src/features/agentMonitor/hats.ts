/**
 * What characters wear, drawn over them from the top row. The first rows lie above the head
 * (`HEAD` of them for a session's character, two for a subagent's); the rest lie on the body.
 * Only things worn go here, hats and glasses, so every character stays the start screen's
 * character underneath. Letters name colors (see `lookColors`): `#` the body, `w` a glint, `k` dim, `b` blue, `m` magenta, `r` red, `g` green, `y` yellow, `c` cyan.
 */

/** Pixel layers laid over each other, a later one's letters over an earlier one's. */
function wear(...layers: (readonly string[])[]): string[] {
  const rows: string[][] = [];
  for (const layer of layers)
    layer.forEach((line, r) => {
      rows[r] ??= [];
      [...line].forEach((ch, c) => {
        if (ch !== '.') rows[r][c] = ch;
      });
    });
  return Array.from(rows, (row) => Array.from(row ?? [], (ch) => ch ?? '.').join(''));
}

/** Dark shades over both eyes, a glint in each lens. */
const SHADES = ['', '', '', '', '....kwkkkkkkwk....', '.....kk....kk.....'];
const CAP = ['', '.....bbbbbbb......', '....bbbbbbbbbbbb..'];
const TOP_HAT = ['......kkkkkk......', '......mmmmmm......', '....kkkkkkkkkk....'];
const BEANIE = ['........yy........', '......rrrrrr......', '....rrrrrrrrrr....'];
const PARTY_HAT = ['........yy........', '.......cccc.......', '......cccccc......'];
const HEADPHONES = [
  '',
  '....kkkkkkkkkk....',
  '...k..........k...',
  '..k............k..',
  '..k............k..',
];
const CROWN = ['', '......y.yy.y......', '......yyyyyy......'];
const STRAW_HAT = ['', '......yyyyyy......', '...yyyggggggyyy...'];

/** A session's character, by its number. The first wears nothing, as on the start screen. */
export const HATS: readonly (readonly string[])[] = [
  [],
  wear(SHADES),
  wear(CAP),
  wear(TOP_HAT),
  wear(BEANIE),
  wear(PARTY_HAT),
  wear(HEADPHONES),
  wear(CROWN),
  wear(CAP, SHADES),
  wear(STRAW_HAT, SHADES),
];

/** A subagent's small character, by its type. */
export const MINI_HATS: readonly (readonly string[])[] = [
  [],
  // Shades.
  ['', '', '', '..kwkkwk..'],
  // Cap.
  ['...bbbb...', '..bbbbbbb.'],
  // Top hat.
  ['...kkkk...', '..kkkkkk..'],
  // Beanie.
  ['....yy....', '..rrrrrr..'],
  // Party hat.
  ['....yy....', '...cccc...'],
  // Hard hat.
  ['', '...yyyy...', '.yyyyyyyy.'],
  // Crown.
  ['...y..y...', '...yyyy...'],
  // Headphones.
  ['', '..kkkkkk..', '.k......k.', '.k......k.'],
];

/** The rows above a small character's head. */
export const MINI_HEAD = 2;

const MINI_BODY = ['..######..', '..#o##o#..', '.########.'];

/** A subagent's pixels, its hat over it. */
export function miniMap(hat: number, step: boolean): string[] {
  const rows = [
    ...Array<string>(MINI_HEAD).fill('..........'),
    ...MINI_BODY,
    step ? '...#..#...' : '..#....#..',
  ].map((row) => [...row]);
  MINI_HATS[hat % MINI_HATS.length].forEach((line, r) =>
    [...line].forEach((ch, c) => {
      if (ch !== '.') rows[r][c] = ch;
    }),
  );
  return rows.map((row) => row.join(''));
}

/** The same type of subagent always looks the same. */
export function miniHatOf(kind: string) {
  let h = 2166136261;
  for (let i = 0; i < kind.length; i++) h = Math.imul(h ^ kind.charCodeAt(i), 16777619);
  return (h >>> 0) % MINI_HATS.length;
}
