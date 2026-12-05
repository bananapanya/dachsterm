import { describe, expect, it } from 'vitest';
import type { LineEdit } from '../../lib/editorLines';
import {
  alignLines,
  blameText,
  lineBlame,
  parsePorcelain,
  trackEdits,
  unavailableText,
  type BlameLine,
  type Origin,
} from './gitBlame';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

/** What Git printed for a renamed file with one unsaved line (`git_blame` tests run the real one). */
const porcelain = [
  `${A} 1 1 1`,
  'author 홍길동 🐶',
  'author-mail <a@example.invalid>',
  'author-time 1700000000',
  'author-tz +0900',
  'committer 홍길동 🐶',
  'summary 첫 커밋 ✨',
  'boundary',
  'filename a.txt',
  '\tone',
  `${B} 2 2 1`,
  'author Bob',
  'author-time 1700086400',
  'summary rename',
  `previous ${A} a.txt`,
  'filename 새 이름.txt',
  '\tTWO\r',
  `${A} 3 3`,
  '\tthree',
  `${ZERO} 4 4 1`,
  'author Not Committed Yet',
  'author-time 1700090000',
  'summary Version of 새 이름.txt from 새 이름.txt',
  `previous ${B} 새 이름.txt`,
  'filename 새 이름.txt',
  '\tfour',
  '',
].join('\n');

const parsed = () => parsePorcelain(porcelain)!;

describe('parsePorcelain', () => {
  it('reads every line, with a commit told once and named by hash after that', () => {
    const lines = parsed();
    expect(lines.map((line) => line.text)).toEqual(['one', 'TWO', 'three', 'four']);
    expect(lines[0].commit).toBe(lines[2].commit);
    expect(lines[0].commit).toMatchObject({
      hash: A,
      author: '홍길동 🐶',
      time: 1700000000,
      summary: '첫 커밋 ✨',
      boundary: true,
      uncommitted: false,
      filename: 'a.txt',
      previous: null,
    });
    expect(lines[1].commit).toMatchObject({
      author: 'Bob',
      boundary: false,
      filename: '새 이름.txt',
      previous: { hash: A, filename: 'a.txt' },
    });
    expect(lines[3].commit.uncommitted).toBe(true);
  });

  it('takes a SHA-256 repository and an empty file', () => {
    const long = 'c'.repeat(64);
    expect(parsePorcelain(`${long} 1 1 1\nauthor x\n\tline\n`)?.[0].commit.hash).toBe(long);
    expect(parsePorcelain('')).toEqual([]);
  });

  it('refuses output that is not the format or misses a line', () => {
    expect(parsePorcelain('fatal: no such path')).toBeNull();
    expect(parsePorcelain(`${A} 2 2 1\nauthor x\n\tline\n`)).toBeNull();
    expect(parsePorcelain(`${A} 1 1 1\nauthor x\n`)).toBeNull();
    expect(parsePorcelain('\tline\n')).toBeNull();
  });
});

describe('alignLines', () => {
  it('matches equal lines and leaves new ones without an origin', () => {
    expect(alignLines(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([0, 1, 2]);
    expect(alignLines(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toEqual([0, null, 1, 2]);
    expect(alignLines(['a', 'b', 'c'], ['a', 'c'])).toEqual([0, 2]);
    expect(alignLines(['a', 'b', 'c', 'd'], ['x', 'c', 'b', 'y'])).toEqual([null, 2, null, null]);
    expect(alignLines([], ['a'])).toEqual([null]);
  });

  it('matches a huge changed middle in order instead of comparing it', () => {
    const blamed = Array.from({ length: 2000 }, (_, i) => `b${i}`);
    const now = Array.from({ length: 1000 }, (_, i) => `n${i}`);
    const origins = alignLines(blamed, now);
    expect(origins).toHaveLength(1000);
    expect(origins[999]).toBe(999);
  });
});

/** Applies edits to a text the way the editor reports them, and follows its origins. */
function edit(
  text: string[],
  origins: Origin[],
  blamed: string[],
  change: (text: string[]) => { edits: LineEdit[]; text: string[] },
) {
  const next = change(text);
  return {
    text: next.text,
    origins: trackEdits(
      origins,
      next.edits,
      (line) => next.text[line - 1] ?? '',
      (origin) => blamed[origin],
    ),
  };
}

describe('trackEdits', () => {
  const blamed = ['one', 'two', 'three'];
  const start = { text: [...blamed], origins: [0, 1, 2] as Origin[] };

  it('keeps the line above a new line from Enter at its end, and below one at its start', () => {
    const end = edit(start.text, start.origins, blamed, () => ({
      edits: [{ from: 2, to: 2, lines: 2 }],
      text: ['one', 'two', '', 'three'],
    }));
    expect(end.origins).toEqual([0, 1, null, 2]);
    const begin = edit(start.text, start.origins, blamed, () => ({
      edits: [{ from: 2, to: 2, lines: 2 }],
      text: ['one', '', 'two', 'three'],
    }));
    expect(begin.origins).toEqual([0, null, 1, 2]);
  });

  it('keeps the origin of a typed-in line, so undoing the typing shows it committed again', () => {
    const typed = edit(start.text, start.origins, blamed, () => ({
      edits: [{ from: 2, to: 2, lines: 1 }],
      text: ['one', 'two!', 'three'],
    }));
    expect(typed.origins).toEqual([0, 1, 2]);
    const lines: BlameLine[] = parsed().slice(0, 3);
    expect(lineBlame(lines, typed.origins, 2, 'two!')).toBeNull();
    expect(lineBlame(lines, typed.origins, 1, 'one')?.hash).toBe(A);
  });

  it('follows a removed line and several edits of one change, named in the text before it', () => {
    const removed = edit(start.text, start.origins, blamed, () => ({
      edits: [{ from: 2, to: 3, lines: 1 }],
      text: ['one', 'three'],
    }));
    expect(removed.origins).toEqual([0, 2]);
    // Two cursors: a line added after "one" and "three" replaced by two lines.
    const both = edit(start.text, start.origins, blamed, () => ({
      edits: [
        { from: 1, to: 1, lines: 2 },
        { from: 3, to: 3, lines: 2 },
      ],
      text: ['one', 'new', 'two', 'three', 'more'],
    }));
    expect(both.origins).toEqual([0, null, 1, 2, null]);
  });
});

describe('what a line shows', () => {
  const now = 1700000000 * 1000 + 3 * 24 * 3600 * 1000;

  it('names the author, when and the title, or that the line is not committed', () => {
    const lines = parsed();
    expect(blameText(lineBlame(lines, [0, 1, 2, 3], 1, 'one'), now)).toBe(
      '홍길동 🐶, 3일 전 · 첫 커밋 ✨',
    );
    // A line Git reads as the working tree's own is not committed either.
    expect(blameText(lineBlame(lines, [0, 1, 2, 3], 4, 'four'), now)).toBe('아직 커밋되지 않음');
    expect(lineBlame(lines, [0, null], 2, 'TWO')).toBeNull();
    expect(unavailableText('outside')).toBe('Git 저장소 밖 파일');
  });
});
