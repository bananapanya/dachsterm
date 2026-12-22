/** An edit as lines that stay, go and come (AC.13), for the chat's own small diff. */

export type DiffLine = { kind: 'same' | 'del' | 'add' | 'gap'; text: string };

/** Two sides larger than this are not compared: every old line goes and every new one comes. */
const maxCells = 400_000;
/** Lines that stay are shown this near a change; the rest of a long run is folded into a gap. */
const context = 2;

/** The lines of `text`. The line break that ends the last one begins no further, empty line. */
function split(text: string) {
  if (!text) return [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** The longest run of lines both sides share, as pairs of their positions. */
function shared(before: string[], after: string[]): [number, number][] {
  const rows = before.length;
  const columns = after.length;
  const width = columns + 1;
  const lengths = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--)
    for (let j = columns - 1; j >= 0; j--)
      lengths[i * width + j] =
        before[i] === after[j]
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (before[i] === after[j]) pairs.push([i++, j++]);
    else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Every line of both sides in reading order: what stays once, what goes before what comes. */
function allLines(before: string[], after: string[]): DiffLine[] {
  if (before.length * after.length > maxCells)
    return [
      ...before.map((text): DiffLine => ({ kind: 'del', text })),
      ...after.map((text): DiffLine => ({ kind: 'add', text })),
    ];
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...shared(before, after), [before.length, after.length] as const]) {
    while (i < x) lines.push({ kind: 'del', text: before[i++] });
    while (j < y) lines.push({ kind: 'add', text: after[j++] });
    if (x < before.length) lines.push({ kind: 'same', text: before[x] });
    i = x + 1;
    j = y + 1;
  }
  return lines;
}

/**
 * The lines to show for an edit, with how many come and go. Long runs that stay are folded to a
 * gap line, as is the mark between the places one call edits (`tool_input.rs`).
 */
export function editLines(before: string, after: string) {
  const lines = allLines(split(before), split(after));
  const near = lines.map(() => false);
  lines.forEach((line, at) => {
    if (line.kind === 'same') return;
    for (let k = Math.max(0, at - context); k <= Math.min(lines.length - 1, at + context); k++)
      near[k] = true;
  });
  const shown: DiffLine[] = [];
  lines.forEach((line, at) => {
    const gap = line.kind === 'same' && (!near[at] || line.text === '⋯');
    if (!gap) shown.push(line);
    else if (shown.at(-1)?.kind !== 'gap') shown.push({ kind: 'gap', text: '⋯' });
  });
  // A gap at either end says nothing: the edit is only part of its file anyway.
  while (shown[0]?.kind === 'gap') shown.shift();
  while (shown.at(-1)?.kind === 'gap') shown.pop();
  return {
    lines: shown,
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'del').length,
  };
}

const known = new WeakMap<object, ReturnType<typeof editLines>>();
/** `editLines` of an edit, worked out once for its counts, its lines and each place showing them. */
export function linesOf(edit: { before: string; after: string }) {
  let lines = known.get(edit);
  if (!lines) known.set(edit, (lines = editLines(edit.before, edit.after)));
  return lines;
}
