/**
 * What characters wear, drawn over them from the top row. The first rows lie above the head
 * (`HEAD` of them for a session's character, two for a subagent's); the rest lie on the body.
 * Letters name colors (see `lookColors`): `#` the body, `o` black, `d` the body's shade, `p` pink,
 * `g` green, `y` yellow, `c` cyan, `k` dim.
 */

/** A session's character, by its number. The first wears nothing, as on the start screen. */
export const HATS: readonly (readonly string[])[] = [
  [],
  // Sunglasses, with a glint on each lens.
  ['', '', '', '', '....ocooooocoo....'],
  // Cat ears.
  ['', '...#..........#...', '...###......###...'],
  // Rabbit ears, pink inside, and a pink nose.
  ['.....##....##.....', '.....#p....p#.....', '.....##....##.....', '', '', '........pp........'],
  // Puppy: floppy ears, a black nose and its tongue out.
  [
    '',
    '',
    '...dd........dd...',
    '..dd..........dd..',
    '..d............d..',
    '........oo........',
    '.........p........',
  ],
  // Sprout.
  ['......gg..gg......', '........gg........', '........gg........'],
  // Party hat.
  ['........yy........', '.......cccc.......', '......cccccc......'],
  // Headphones.
  ['', '....kkkkkkkkkk....', '...k..........k...', '..k............k..', '..k............k..'],
  // Antenna.
  ['............yy....', '............k.....', '............k.....'],
  // Crown.
  ['', '......y.yy.y......', '......yyyyyy......'],
];

/** A subagent's small character, by its type. */
export const MINI_HATS: readonly (readonly string[])[] = [
  [],
  // Sunglasses.
  ['', '', '', '..oooooo..'],
  // Cat ears.
  ['', '..#....#..'],
  // Rabbit ears.
  ['...#..#...', '...#..#...'],
  // Puppy ears.
  ['', '', '.d......d.', '.d......d.'],
  // Sprout.
  ['...g..g...', '....gg....'],
  // Party hat.
  ['....yy....', '...cccc...'],
  // Hard hat.
  ['', '...yyyy...', '.yyyyyyyy.'],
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
