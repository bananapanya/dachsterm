/**
 * Conflict blocks in a file's text (GV.8): Git's markers, read so one block at a time can be
 * replaced by a side. Lines are as the editor gives them, without line endings; a `\r` left at a
 * line's end, as in a file read with mixed endings, is kept in the text and ignored in a marker.
 */
export type ConflictBlock = {
  /** Indexes into the lines: the `<<<<<<<` line, the `|||||||` line of a diff3 block or null,
   * the `=======` line and the `>>>>>>>` line. */
  start: number;
  base: number | null;
  middle: number;
  end: number;
  /** What follows the markers, such as `HEAD` and a branch or `<hash> (<subject>)`. */
  current: string;
  incoming: string;
};

export type ConflictChoice = 'current' | 'incoming' | 'both';

type Marker = 'start' | 'base' | 'middle' | 'end';

/**
 * A marker of Git's default size, alone or followed by a space and a label. Longer runs, such as
 * the inner markers of a nested conflict, are text.
 */
function markerOf(line: string): { kind: Marker; label: string } | null {
  const text = line.endsWith('\r') ? line.slice(0, -1) : line;
  const kinds: [string, Marker][] = [
    ['<<<<<<<', 'start'],
    ['|||||||', 'base'],
    ['=======', 'middle'],
    ['>>>>>>>', 'end'],
  ];
  for (const [mark, kind] of kinds) {
    if (!text.startsWith(mark)) continue;
    const rest = text.slice(mark.length);
    if (kind === 'middle') return rest.trim() ? null : { kind, label: '' };
    if (rest === '' || rest.startsWith(' ')) return { kind, label: rest.trim() };
  }
  return null;
}

/**
 * Every well-formed block, in order. A block with a start inside it, a second middle, a base after
 * the middle, or no end is left alone, together with whatever it encloses: guessing there could
 * replace the wrong lines.
 */
export function conflictBlocks(lines: readonly string[]): ConflictBlock[] {
  const blocks: ConflictBlock[] = [];
  let at = 0;
  while (at < lines.length) {
    const opening = markerOf(lines[at]!);
    if (opening?.kind !== 'start') {
      at++;
      continue;
    }
    let base: number | null = null;
    let middle: number | null = null;
    let broken = false;
    let depth = 1;
    let line = at + 1;
    for (; line < lines.length; line++) {
      const marker = markerOf(lines[line]!);
      if (!marker) continue;
      if (marker.kind === 'start') {
        broken = true;
        depth++;
      } else if (marker.kind === 'end') {
        depth--;
        if (depth === 0) break;
      } else if (depth > 1) continue;
      else if (marker.kind === 'base' && middle === null && base === null) base = line;
      else if (marker.kind === 'middle' && middle === null) middle = line;
      else broken = true;
    }
    if (line >= lines.length) break;
    if (!broken && middle !== null)
      blocks.push({
        start: at,
        base,
        middle,
        end: line,
        current: opening.label,
        incoming: markerOf(lines[line]!)!.label,
      });
    at = line + 1;
  }
  return blocks;
}

/** The lines that replace the whole block, markers included, for a choice. */
export function pickLines(
  lines: readonly string[],
  block: ConflictBlock,
  choice: ConflictChoice,
): string[] {
  const current = lines.slice(block.start + 1, block.base ?? block.middle);
  const incoming = lines.slice(block.middle + 1, block.end);
  if (choice === 'current') return current;
  if (choice === 'incoming') return incoming;
  return [...current, ...incoming];
}

/** Whether two answers of `conflictBlocks` would draw the same buttons. */
export const sameBlocks = (a: readonly ConflictBlock[], b: readonly ConflictBlock[]) =>
  a.length === b.length &&
  a.every((block, index) => JSON.stringify(block) === JSON.stringify(b[index]));
