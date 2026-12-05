import { describe, expect, it, vi } from 'vitest';
import { subscribeGitChanges, type GitChange } from '../../lib/gitChanges';
import type { DiffChange, DiffPick } from './editorTypes';
import type { DiffSide, GitFileDiff } from './gitFileDiff';
import {
  applyGitLines,
  chooseLines,
  lineOps,
  linesBlock,
  linesFailureText,
  seenOf,
} from './gitLines';

const calls = vi.hoisted(() => [] as { command: string; args: Record<string, unknown> }[]);
vi.mock('../../lib/ipc', async (original) => ({
  ...(await original<typeof import('../../lib/ipc')>()),
  call: (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
    return Promise.resolve({ kind: 'done', commands: ['git apply --cached -'] });
  },
}));

const change = (
  originalStart: number,
  originalEnd: number,
  modifiedStart: number,
  modifiedEnd: number,
): DiffChange => ({ originalStart, originalEnd, modifiedStart, modifiedEnd });
// Line 3 replaced by two lines, lines 8-9 removed after line 6 of the right, line 12 added after
// line 9 of the left.
const changes = [change(3, 3, 3, 4), change(8, 9, 6, 0), change(9, 0, 10, 10)];
const pick = (over: Partial<DiffPick>): DiffPick => ({
  side: 'modified',
  selections: [],
  cursor: 1,
  ...over,
});

describe('which lines a right-click means', () => {
  it('takes the selected lines of the side they are on, merged', () => {
    const selections = [
      { start: 4, end: 4 },
      { start: 3, end: 3 },
      { start: 20, end: 21 },
    ];
    expect(chooseLines(pick({ selections }), changes)).toEqual({
      old: [],
      new: [
        [3, 4],
        [20, 21],
      ],
    });
    expect(chooseLines(pick({ side: 'original', selections }), changes)).toEqual({
      old: [
        [3, 4],
        [20, 21],
      ],
      new: [],
    });
  });

  it('adds a removal or addition the selection borders on the other side', () => {
    // Lines 8-9 of the left were removed after line 6 of the right.
    expect(chooseLines(pick({ selections: [{ start: 7, end: 7 }] }), changes)).toEqual({
      old: [[8, 9]],
      new: [[7, 7]],
    });
    expect(chooseLines(pick({ selections: [{ start: 6, end: 6 }] }), changes)?.old).toEqual([
      [8, 9],
    ]);
    expect(chooseLines(pick({ selections: [{ start: 1, end: 2 }] }), changes)?.old).toEqual([]);
    // Line 10 of the right was added after line 9 of the left.
    const added = chooseLines(
      pick({ side: 'original', selections: [{ start: 9, end: 9 }] }),
      changes,
    );
    expect(added).toEqual({ old: [[9, 9]], new: [[10, 10]] });
  });

  it('takes the whole change at the cursor without a selection', () => {
    expect(chooseLines(pick({ cursor: 4 }), changes)).toEqual({ old: [[3, 3]], new: [[3, 4]] });
    expect(chooseLines(pick({ side: 'original', cursor: 3 }), changes)).toEqual({
      old: [[3, 3]],
      new: [[3, 4]],
    });
    // A removal has no lines of its own on the right: the line after it stands for it.
    expect(chooseLines(pick({ cursor: 7 }), changes)).toEqual({ old: [[8, 9]], new: [] });
    expect(chooseLines(pick({ side: 'original', cursor: 10 }), changes)).toEqual({
      old: [],
      new: [[10, 10]],
    });
    // A removal at the very top sits before line 1.
    expect(chooseLines(pick({ cursor: 1 }), [change(1, 2, 0, 0)])).toEqual({
      old: [[1, 2]],
      new: [],
    });
  });

  it('has nothing to offer where nothing changed', () => {
    expect(chooseLines(pick({ cursor: 15 }), changes)).toBeNull();
    expect(chooseLines(pick({ cursor: 1 }), [])).toBeNull();
    expect(chooseLines(pick({ side: 'original', selections: [{ start: 1, end: 2 }] }), [])).toEqual(
      {
        old: [[1, 2]],
        new: [],
      },
    );
  });
});

const text = (
  value: string,
  over: Partial<Extract<DiffSide, { kind: 'text' }>> = {},
): DiffSide => ({
  kind: 'text',
  text: value,
  encoding: 'utf-8',
  lossy: false,
  hash: `h-${value}`,
  ...over,
});
const sides = (original: DiffSide, modified: DiffSide): GitFileDiff => ({ original, modified });

describe('when a diff tab acts on lines', () => {
  it('offers what each comparison can do', () => {
    expect(lineOps({ kind: 'indexWorktree', deleted: false })).toEqual(['stage', 'discard']);
    expect(lineOps({ kind: 'headIndex' })).toEqual(['unstage']);
    expect(lineOps({ kind: 'untracked' })).toEqual(['stage']);
    expect(lineOps({ kind: 'commit', hash: 'a', parent: null })).toEqual([]);
  });

  it('stops where the lines it shows may not be the lines Git has', () => {
    const plain = sides(text('a\r\nb\n'), text('a\r\nB\n'));
    expect(linesBlock(plain, true, false)).toBeNull();
    expect(linesBlock(plain, false, false)).toBe('notLive');
    expect(linesBlock(plain, true, true)).toBe('unsaved');
    expect(linesBlock(sides(text('a'), text('b', { lossy: true })), true, false)).toBe('lossy');
    expect(linesBlock(sides(text('a\rb\n'), text('a')), true, false)).toBe('loneCr');
    expect(linesBlock(sides({ kind: 'absent' }, text('x\r')), true, false)).toBe('loneCr');
  });

  it('sends the sides it showed, so a changed file is not acted on', () => {
    expect(seenOf(sides({ kind: 'absent' }, text('x')))).toEqual({
      original: null,
      modified: 'h-x',
    });
  });

  it('sends one action and tells open diffs and the Git view', async () => {
    const heard: GitChange[] = [];
    const stop = subscribeGitChanges((change) => heard.push(change));
    const source = { kind: 'ssh' as const, connectionId: 'c1' };
    const result = await applyGitLines({
      source,
      root: '/srv/app',
      path: 'a.ts',
      oldPath: null,
      op: 'stage',
      untracked: true,
      choice: { old: [], new: [[2, 3]] },
      seen: { original: null, modified: 'h' },
    });
    stop();
    expect(result).toEqual({ kind: 'done', commands: ['git apply --cached -'] });
    expect(calls).toEqual([
      {
        command: 'git_apply',
        args: {
          source,
          root: '/srv/app',
          action: {
            kind: 'lines',
            path: 'a.ts',
            oldPath: null,
            op: 'stage',
            untracked: true,
            old: [],
            new: [[2, 3]],
            seen: { original: null, modified: 'h' },
          },
        },
      },
    ]);
    expect(heard).toEqual([
      { kind: 'index', source, root: '/srv/app' },
      { kind: 'saved', source },
    ]);
  });

  it('says why it stopped, before what Git said', () => {
    const failed = (reason: 'lineEndings' | 'git', detail = '') =>
      linesFailureText({ kind: 'failed', commands: [], reason, detail });
    expect(failed('lineEndings')).toContain('줄바꿈');
    expect(failed('git', 'error: patch failed: a.ts:1')).toBe('error: patch failed: a.ts:1');
    expect(failed('git')).toBe('Git 명령이 실패했습니다.');
  });
});
