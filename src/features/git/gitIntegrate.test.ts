import { describe, expect, it, vi } from 'vitest';
import type { GraphCommit } from './commitGraphModel';
import { commitMenuItems } from './commitGraphMenu';
import {
  commitActionItems,
  conflictRowItems,
  deletedSides,
  integrateRefItems,
  isIntegrateRequest,
  markResolved,
  pausedText,
  progressText,
  revertMessage,
  sideNames,
  type GitProgress,
} from './gitIntegrate';
import { refItems } from './gitManage';
import type { GitRow, GitViewRepo } from './gitViewModel';
import type { GitApplyResult } from './gitWrite';

const head = 'a'.repeat(40);
const other = 'b'.repeat(40);
const labels = (items: { label: string }[]) => items.map((item) => item.label);
const repo = (over: Partial<GitViewRepo> = {}) => ({
  branch: 'main',
  oid: head,
  progress: null,
  ...over,
});
const commit = (over: Partial<GraphCommit> = {}): GraphCommit => ({
  hash: other,
  parents: [head],
  author: 'x',
  time: 1,
  refs: [],
  subject: '고친 것',
  ...over,
});
const rebase: GitProgress = {
  operation: 'rebase',
  ours: 'main',
  theirs: '1a2b3c4 고친 것',
  branch: 'feat',
  step: [2, 5],
};

describe('merge and rebase on a branch menu', () => {
  it('offers both into the current branch, and asks first', () => {
    const ask = vi.fn();
    const items = integrateRefItems(
      { kind: 'branch', name: 'feat', current: false },
      { busy: false, ask, repo: repo() },
    );
    expect(labels(items)).toEqual([
      '현재 브랜치(main)에 병합…',
      '현재 브랜치(main)를 이 위로 rebase…',
    ]);
    items[0]!.run();
    expect(ask).toHaveBeenLastCalledWith({
      kind: 'merge',
      ref: 'refs/heads/feat',
      name: 'feat',
      head,
      current: 'main',
    });
    const remote = integrateRefItems(
      { kind: 'remote', name: 'origin/feat' },
      { busy: false, ask, repo: repo() },
    );
    remote[1]!.run();
    expect(ask).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'rebase', ref: 'refs/remotes/origin/feat' }),
    );
  });

  it('has nothing for the current branch or a tag, and says why it cannot run', () => {
    const actions = { busy: false, ask: vi.fn(), repo: repo() };
    expect(integrateRefItems({ kind: 'branch', name: 'main', current: true }, actions)).toEqual([]);
    expect(integrateRefItems({ kind: 'tag', name: 'v1' }, actions)).toEqual([]);
    const target = { kind: 'branch', name: 'feat', current: false } as const;
    const detached = integrateRefItems(target, { ...actions, repo: repo({ branch: null }) });
    expect(detached[0]).toMatchObject({
      disabled: true,
      hint: '브랜치에 있을 때만 할 수 있습니다',
    });
    const busyLine = integrateRefItems(target, { ...actions, repo: repo({ progress: rebase }) });
    expect(busyLine[1]).toMatchObject({ disabled: true });
    expect(busyLine[1]!.hint).toContain('진행 중인 작업');
  });

  it('sits in the branch menu after rename and delete', () => {
    const items = refItems(
      { kind: 'branch', name: 'feat', current: false },
      {
        busy: false,
        ask: vi.fn(),
        type: vi.fn(),
        remote: 'origin',
        integrate: (target) =>
          integrateRefItems(target, { busy: false, ask: vi.fn(), repo: repo() }),
      },
    );
    expect(labels(items).slice(0, 4)).toEqual([
      '이름 바꾸기…',
      '삭제…',
      '현재 브랜치(main)에 병합…',
      '현재 브랜치(main)를 이 위로 rebase…',
    ]);
  });
});

describe('a commit row menu', () => {
  const actions = (over = {}) => ({ busy: false, ask: vi.fn(), repo: repo(), ...over });

  it('copies, then cherry-picks, reverts, checks out and branches, each asking first', () => {
    const ask = vi.fn();
    const items = commitMenuItems(commit(), vi.fn(), actions({ ask }));
    expect(labels(items)).toEqual([
      '해시 복사',
      '제목 복사',
      'cherry-pick…',
      '되돌리는 커밋 만들기…',
      '이 커밋으로 checkout…',
      '여기서 브랜치 만들기…',
    ]);
    items.slice(2).forEach((item) => item.run());
    expect(ask.mock.calls.map(([request]) => request.kind)).toEqual([
      'cherryPick',
      'revert',
      'checkoutCommit',
      'branchAt',
    ]);
    expect(ask.mock.calls[0]![0]).toEqual({
      kind: 'cherryPick',
      commit: { hash: other, subject: '고친 것' },
      head,
      current: 'main',
    });
    expect(labels(commitMenuItems(commit(), vi.fn()))).toHaveLength(2);
  });

  it('blocks a merge commit with the reason, and HEAD itself for a cherry-pick', () => {
    const merge = commitActionItems(commit({ parents: [head, other] }), actions());
    expect(merge[0]).toMatchObject({ disabled: true });
    expect(merge[0]!.hint).toContain('-m');
    expect(merge[1]).toMatchObject({ disabled: true });
    expect(merge[2]!.disabled).toBe(false);
    const own = commitActionItems(commit({ hash: head }), actions());
    expect(own[0]).toMatchObject({ disabled: true, hint: '이미 현재 커밋입니다' });
    expect(own[1]!.disabled).toBe(false);
    const stopped = commitActionItems(commit(), actions({ repo: repo({ progress: rebase }) }));
    expect(stopped.map((item) => item.disabled)).toEqual([true, true, true, false]);
  });

  it("starts a revert with Git's own message", () => {
    expect(revertMessage({ hash: other, subject: 'x "y"' })).toBe(
      `Revert "x "y""\n\nThis reverts commit ${other}.`,
    );
  });
});

describe('what is in progress', () => {
  it('says what, between what, how far and how many conflicts', () => {
    expect(progressText(rebase, 2)).toBe('rebase 진행 중 · feat → main · 2/5 · 충돌 2개');
    expect(
      progressText(
        { operation: 'merge', ours: 'main', theirs: 'feat', branch: null, step: null },
        0,
      ),
    ).toBe('병합 진행 중 · feat → main');
    expect(
      progressText({ operation: 'cherryPick', ours: '', theirs: '', branch: null, step: null }, 1),
    ).toBe('cherry-pick 진행 중 · 충돌 1개');
  });

  it('names the sides from the operation, or from the markers when it is unknown', () => {
    const markers = { current: 'HEAD', incoming: '1a2b3c4 (고친 것)' };
    expect(sideNames(rebase, markers)).toEqual({ current: 'main', incoming: '1a2b3c4 고친 것' });
    expect(sideNames(null, markers)).toEqual(markers);
    expect(sideNames({ ...rebase, ours: '' }, markers).current).toBe('HEAD');
  });

  it('tells a pause for conflicts from another stop', () => {
    const paused = (
      conflicts: number,
      detail = '',
    ): Extract<GitApplyResult, { kind: 'paused' }> => ({
      kind: 'paused',
      commands: [],
      operation: 'merge',
      conflicts,
      detail,
    });
    expect(pausedText(paused(3))).toContain('3개');
    expect(pausedText(paused(0, 'error: empty'))).toBe('Git이 중간에 멈췄습니다. error: empty');
  });
});

describe('an unresolved file', () => {
  const row = (conflict: string): GitRow => ({
    key: 'conflict:a.txt',
    group: 'conflict',
    path: 'a.txt',
    oldPath: null,
    change: 'conflict',
    readable: true,
    conflict,
  });

  it('takes a side named for what it is, and says when that side deleted the file', () => {
    const ask = vi.fn();
    const items = conflictRowItems(row('DU'), { busy: false, ask, progress: rebase });
    expect(labels(items)).toEqual([
      '현재 것으로 — 파일 지움 (main)',
      '들어오는 것으로 (1a2b3c4 고친 것)',
    ]);
    items[1]!.run();
    expect(ask).toHaveBeenCalledWith({
      kind: 'resolveSide',
      path: 'a.txt',
      side: 'theirs',
      label: '들어오는 것으로 (1a2b3c4 고친 것)',
    });
    expect(labels(conflictRowItems(row('UU'), { busy: false, ask, progress: null }))).toEqual([
      '현재 것으로',
      '들어오는 것으로',
    ]);
    expect(deletedSides('UD')).toEqual({ ours: false, theirs: true });
    expect(
      conflictRowItems({ ...row('UU'), group: 'changes' }, { busy: false, ask, progress: null }),
    ).toEqual([]);
  });

  it('asks before marking a file with markers left, and never skips the check itself', async () => {
    const ask = vi.fn();
    const answers: GitApplyResult[] = [
      { kind: 'failed', commands: [], reason: 'markers', detail: '' },
      { kind: 'done', commands: ['git add -A -- a.txt'] },
    ];
    const run = vi.fn(async () => answers.shift()!);
    await markResolved(run, ask, 'a.txt');
    expect(run).toHaveBeenCalledWith({
      kind: 'resolve',
      path: 'a.txt',
      side: 'resolved',
      check: true,
    });
    expect(ask).toHaveBeenCalledWith({ kind: 'markers', path: 'a.txt' });
    await markResolved(run, ask, 'a.txt');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(isIntegrateRequest({ kind: 'markers', path: 'a' })).toBe(true);
    expect(isIntegrateRequest({ kind: 'tag' })).toBe(false);
  });
});
