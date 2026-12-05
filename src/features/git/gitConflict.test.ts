import { describe, expect, it } from 'vitest';
import { conflictBlocks, pickLines, sameBlocks } from './gitConflict';

const merge = [
  'top',
  '<<<<<<< HEAD',
  'mine 1',
  'mine 2',
  '=======',
  'theirs',
  '>>>>>>> feat/x',
  'bottom',
];

describe('conflict blocks', () => {
  it('finds a block with the names after its markers', () => {
    expect(conflictBlocks(merge)).toEqual([
      { start: 1, base: null, middle: 4, end: 6, current: 'HEAD', incoming: 'feat/x' },
    ]);
  });

  it('reads a diff3 block and keeps the base out of every choice', () => {
    const lines = [
      '<<<<<<< HEAD',
      'mine',
      '||||||| merged common ancestors',
      'base',
      '=======',
      'theirs',
      '>>>>>>> 1a2b3c4 (제목)',
    ];
    const [block] = conflictBlocks(lines);
    expect(block).toMatchObject({ base: 2, middle: 4, incoming: '1a2b3c4 (제목)' });
    expect(pickLines(lines, block!, 'current')).toEqual(['mine']);
    expect(pickLines(lines, block!, 'incoming')).toEqual(['theirs']);
    expect(pickLines(lines, block!, 'both')).toEqual(['mine', 'theirs']);
  });

  it('chooses one block at a time and keeps each line as it was', () => {
    const [block] = conflictBlocks(merge);
    expect(pickLines(merge, block!, 'current')).toEqual(['mine 1', 'mine 2']);
    expect(pickLines(merge, block!, 'incoming')).toEqual(['theirs']);
    expect(pickLines(merge, block!, 'both')).toEqual(['mine 1', 'mine 2', 'theirs']);
  });

  it('keeps CRLF lines whole and still reads their markers', () => {
    const text = 'a\r\n<<<<<<< HEAD\r\nmine\r\n=======\r\ntheirs\r\n>>>>>>> other\r\nz\r\n';
    const lines = text.split('\n');
    const [block] = conflictBlocks(lines);
    expect(block).toMatchObject({ start: 1, end: 5, current: 'HEAD', incoming: 'other' });
    const replaced = [
      ...lines.slice(0, block!.start),
      ...pickLines(lines, block!, 'incoming'),
      ...lines.slice(block!.end + 1),
    ].join('\n');
    expect(replaced).toBe('a\r\ntheirs\r\nz\r\n');
  });

  it('finds an empty side and markers without a name', () => {
    const lines = ['<<<<<<<', '=======', 'added', '>>>>>>>'];
    const [block] = conflictBlocks(lines);
    expect(block).toMatchObject({ current: '', incoming: '' });
    expect(pickLines(lines, block!, 'current')).toEqual([]);
  });

  it('leaves nested, broken and unfinished blocks alone', () => {
    const nested = [
      '<<<<<<< HEAD',
      'a',
      '<<<<<<< inner',
      'b',
      '=======',
      'c',
      '>>>>>>> inner',
      '=======',
      'd',
      '>>>>>>> other',
      ...merge,
    ];
    // Only the well-formed block after the nested one.
    expect(conflictBlocks(nested).map((block) => block.start)).toEqual([11]);
    expect(conflictBlocks(['<<<<<<< a', 'x', '>>>>>>> b'])).toEqual([]);
    expect(conflictBlocks(['<<<<<<< a', '=======', '=======', '>>>>>>> b'])).toEqual([]);
    expect(conflictBlocks(['<<<<<<< a', '=======', '||||||| base', '>>>>>>> b'])).toEqual([]);
    expect(conflictBlocks(['<<<<<<< a', 'x', '======='])).toEqual([]);
  });

  it('does not take other runs of the same characters for markers', () => {
    const lines = [
      'Title',
      '=======',
      '<<<<<<<< eight',
      '<<<<<<<x',
      '>>>>>>> lone end',
      '======= not a middle',
    ];
    expect(conflictBlocks(lines)).toEqual([]);
  });

  it('compares answers by what they would draw', () => {
    expect(sameBlocks(conflictBlocks(merge), conflictBlocks([...merge]))).toBe(true);
    expect(sameBlocks(conflictBlocks(merge), conflictBlocks(['x', ...merge]))).toBe(false);
  });
});
