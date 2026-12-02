import { describe, expect, it } from 'vitest';
import { setLocale } from '../../../lib/i18n';
import {
  blockedReason,
  buildTree,
  containerLabel,
  countLabel,
  formatModified,
  openAtFirst,
  visibleRows,
  type ArchiveEntry,
  type ArchiveNode,
} from './archiveModel';

const file = (name: string, size = 1): ArchiveEntry => ({
  name,
  kind: 'file',
  size,
  modified: 1_700_000_000,
});
const folder = (name: string): ArchiveEntry => ({
  name,
  kind: 'directory',
  size: 0,
  modified: 1_600_000_000,
});
const shape = (nodes: ArchiveNode[]): unknown[] =>
  nodes.map((node) => (node.children.length ? [node.label, shape(node.children)] : node.label));

describe('buildTree', () => {
  it('puts entries under their folders, folders first and names in number order', () => {
    const tree = buildTree([
      file('b.txt'),
      file('docs/part10.md'),
      file('docs/part2.md'),
      folder('docs'),
      file('a.txt'),
      folder('empty'),
    ]);
    expect(shape(tree)).toEqual([['docs', ['part2.md', 'part10.md']], 'empty', 'a.txt', 'b.txt']);
    expect(tree[0]).toMatchObject({ path: 'docs', kind: 'directory', modified: 1_600_000_000 });
    expect(tree[0].children[0]).toMatchObject({ path: 'docs/part2.md', key: 'docs/part2.md' });
  });

  it('makes the folders an archive did not list itself', () => {
    const tree = buildTree([file('src/main/App.java'), file('src/readme.md')]);
    expect(shape(tree)).toEqual([['src', [['main', ['App.java']], 'readme.md']]]);
    // Nothing in the archive is named `src`, so there is no entry to ask for.
    expect(tree[0]).toMatchObject({ path: null, kind: 'directory', modified: null });
  });

  it('keeps a file and a folder of one name apart', () => {
    const tree = buildTree([file('a'), file('a/b.txt')]);
    expect(shape(tree)).toEqual([['a', ['b.txt']], 'a']);
    expect(new Set(tree.map((node) => node.key)).size).toBe(2);
  });

  it('lists names that are no path last, as they were stored', () => {
    const tree = buildTree([
      { name: '../../etc/passwd', kind: 'unsafe', size: 0, modified: null },
      file('ok.txt'),
      { name: '/abs/file', kind: 'unsafe', size: 0, modified: null },
    ]);
    expect(tree.map((node) => node.label)).toEqual(['ok.txt', '../../etc/passwd', '/abs/file']);
    expect(tree[1]).toMatchObject({ kind: 'unsafe', path: null });
    expect(tree[1].key).not.toBe(tree[2].key);
  });

  it('holds a full list', () => {
    const entries = Array.from({ length: 50_000 }, (_, index) =>
      file(`dir${index % 100}/f${index}`),
    );
    const tree = buildTree(entries);
    expect(tree).toHaveLength(100);
    expect(tree[1].label).toBe('dir1');
    expect(tree[1].children).toHaveLength(500);
  });
});

describe('visibleRows', () => {
  const tree = buildTree([file('top/in/deep.txt'), file('top/a.txt'), file('z.txt')]);

  it('shows a folder’s children only while it is open', () => {
    const closed = visibleRows(tree, new Set());
    expect(closed.map((row) => [row.node.label, row.depth])).toEqual([
      ['top', 0],
      ['z.txt', 0],
    ]);
    const open = visibleRows(tree, new Set(['top/']));
    expect(open.map((row) => [row.node.label, row.depth, row.expanded])).toEqual([
      ['top', 0, true],
      ['in', 1, false],
      ['a.txt', 1, false],
      ['z.txt', 0, false],
    ]);
  });

  it('opens a lone top folder and the lone folders inside it', () => {
    expect([...openAtFirst(tree)]).toEqual([]);
    const wrapped = buildTree([file('pkg/only/a.txt'), file('pkg/only/b.txt')]);
    expect([...openAtFirst(wrapped)]).toEqual(['pkg/', 'pkg/only/']);
    expect(visibleRows(wrapped, openAtFirst(wrapped))).toHaveLength(4);
    expect([...openAtFirst(buildTree([file('one.txt')]))]).toEqual([]);
  });
});

describe('words', () => {
  it('shows a zoneless clock as it was written and other times in this zone', () => {
    // 2024-02-29 12:34:56 on the packer's clock.
    expect(formatModified(1_709_210_096, true)).toBe('2024-02-29 12:34');
    const here = new Date(1_709_210_096_000);
    const local = formatModified(1_709_210_096, false);
    expect(local.slice(-5)).toBe(
      `${String(here.getHours()).padStart(2, '0')}:${String(here.getMinutes()).padStart(2, '0')}`,
    );
    expect(formatModified(null, true)).toBe('');
    expect(formatModified(Number.MAX_VALUE, false)).toBe('');
  });

  it('says why a row cannot be opened', () => {
    expect(blockedReason('file')).toBeNull();
    expect(blockedReason('directory')).toBeNull();
    expect(blockedReason('unsafe')).toContain('열 수 없는 항목');
    expect(blockedReason('link')).toContain('링크');
    expect(blockedReason('special')).toContain('특수');
  });

  it('counts the entries and says when the list was cut', () => {
    const entries = Array.from({ length: 1234 }, (_, index) => file(`f${index}`));
    expect(countLabel({ entries, truncated: false })).toBe('항목 1,234개');
    expect(countLabel({ entries, truncated: true })).toBe('항목 1,234개 (앞부분만 표시)');
    expect(containerLabel('tar.gz')).toBe('TAR.GZ 압축');
    expect(containerLabel('rar')).toBe('압축 파일');
  });

  it('names the archive and its count in the display language', () => {
    const entries = Array.from({ length: 1234 }, (_, index) => file(`f${index}`));
    setLocale('en');
    try {
      expect(countLabel({ entries, truncated: true })).toBe('Entries: 1,234 (first part only)');
      expect(containerLabel('zip')).toBe('ZIP archive');
      expect(containerLabel('toString')).toBe('Archive');
    } finally {
      setLocale('ko');
    }
  });
});
