import { describe, expect, it, vi } from 'vitest';
import type { DiffFile } from './gitDiff';
import {
  commitFile,
  compareFile,
  comparePair,
  fileHistoryItem,
  historyItems,
  historyRows,
  pickRows,
  type FileCommit,
} from './fileHistory';

const entry = (path: string, over: Partial<DiffFile> = {}): DiffFile => ({
  path,
  oldPath: null,
  change: 'modified',
  added: null,
  removed: null,
  binary: false,
  readable: true,
  ...over,
});
const commit = (hash: string, files: DiffFile[], parents = ['p']): FileCommit => ({
  hash,
  parents,
  author: '홍길동',
  time: 1_796_461_922,
  subject: `제목 ${hash}`,
  files,
});

// Newest first, as `git log --follow` lists them.
const commits = [
  commit('e', [entry('src/새 이름.txt')]),
  commit('m', [], ['d', 's']),
  commit('d', [entry('src/새 이름.txt', { change: 'renamed', oldPath: 'old/첫 파일.txt' })]),
  commit('b', [entry('old/첫 파일.txt')]),
  commit('a', [entry('old/첫 파일.txt', { change: 'added' })], []),
];
const rows = historyRows(commits, 'src/새 이름.txt');

describe('reading a file history', () => {
  it('gives each commit the name the file had in it, across a rename and a merge', () => {
    expect(rows.map((row) => [row.hash, row.path, row.oldPath, row.change])).toEqual([
      ['e', 'src/새 이름.txt', null, 'modified'],
      ['m', 'src/새 이름.txt', null, null],
      ['d', 'src/새 이름.txt', 'old/첫 파일.txt', 'renamed'],
      ['b', 'old/첫 파일.txt', null, 'modified'],
      ['a', 'old/첫 파일.txt', null, 'added'],
    ]);
    expect(rows[0]).toMatchObject({ author: '홍길동', subject: '제목 e' });
  });

  it('keeps a name that is not UTF-8 from being asked for', () => {
    const [row] = historyRows([commit('x', [entry('a�', { readable: false })])], 'a');
    expect(row).toMatchObject({ path: 'a�', readable: false });
  });

  it('opens one commit against its first parent, under its own names', () => {
    expect(commitFile(rows[2]!)).toEqual({
      file: entry('src/새 이름.txt', { oldPath: 'old/첫 파일.txt', change: 'renamed' }),
      origin: { hash: 'd', parent: 'p' },
    });
    expect(commitFile(rows[1]!).origin).toEqual({ hash: 'm', parent: 'd' });
    expect(commitFile(rows[4]!).origin.parent).toBeNull();
  });
});

describe('picking two rows', () => {
  it('picks one on a click and up to two with a modifier', () => {
    expect(pickRows(['a'], 'b', false)).toEqual(['b']);
    expect(pickRows(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(pickRows(['a', 'b'], 'a', true)).toEqual(['b']);
    expect(pickRows(['a', 'b'], 'c', true)).toEqual(['b', 'c']);
    expect(pickRows([], 'a', true)).toEqual(['a']);
  });

  it('compares the older on the left, by its own name', () => {
    const pair = comparePair(rows, ['e', 'b'], 'b')!;
    expect([pair.older.hash, pair.newer.hash]).toEqual(['b', 'e']);
    expect(compareFile(pair)).toEqual({ path: 'src/새 이름.txt', oldPath: 'old/첫 파일.txt' });
    // A row outside the two picked ones is compared with the last pick.
    const other = comparePair(rows, ['e', 'd'], 'a')!;
    expect([other.older.hash, other.newer.hash]).toEqual(['a', 'd']);
    expect(compareFile(comparePair(rows, ['e'], 'm')!)).toEqual({
      path: 'src/새 이름.txt',
      oldPath: null,
    });
    expect(comparePair(rows, ['e'], 'e')).toBeNull();
    expect(comparePair(rows, [], 'e')).toBeNull();
    expect(comparePair(rows, ['gone'], 'e')).toBeNull();
  });
});

describe('a row menu', () => {
  const actions = () => ({ open: vi.fn(), compare: vi.fn(), copy: vi.fn() });

  it('opens, compares with the picked row and copies the hash', () => {
    const run = actions();
    const items = historyItems(rows, ['b'], rows[0]!, run);
    expect(items.map((item) => [item.label, !!item.disabled])).toEqual([
      ['diff 열기', false],
      ['선택한 커밋과 비교', false],
      ['커밋 해시 복사', false],
    ]);
    items[1]!.run();
    expect(run.compare.mock.calls[0]![0].older.hash).toBe('b');
    items[2]!.run();
    expect(run.copy).toHaveBeenCalledWith('e');
  });

  it('says why it cannot compare with nothing else picked', () => {
    const items = historyItems(rows, ['e'], rows[0]!, actions());
    expect(items[1]).toMatchObject({
      disabled: true,
      hint: '비교할 다른 커밋을 Ctrl+클릭(macOS는 ⌘+클릭)으로 고르세요',
    });
    const run = vi.fn();
    expect(fileHistoryItem(run, true)).toMatchObject({ label: '파일 기록', disabled: true });
  });
});
