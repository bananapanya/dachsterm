import { describe, expect, it, vi } from 'vitest';
import {
  deleteBranch,
  headPushed,
  ignoreChoices,
  pushRemote,
  refItems,
  refTargetOf,
  remoteDeleteCommand,
  rowManageItems,
  stashItems,
  stashLabel,
  tagPushCommand,
  undoCommitItem,
  type RefActions,
  type StashEntry,
} from './gitManage';
import { branchPicks, failureText, type GitApplyResult } from './gitWrite';
import type { GitRow, GitViewRepo } from './gitViewModel';

const hash = 'a'.repeat(40);
const refActions = (over: Partial<RefActions> = {}): RefActions => ({
  busy: false,
  ask: vi.fn(),
  type: vi.fn(),
  remote: 'origin',
  ...over,
});
const labels = (items: { label: string }[]) => items.map((item) => item.label);
const repo = (over: Partial<GitViewRepo> = {}): GitViewRepo => ({
  kind: 'repo',
  root: '/srv/app',
  branch: 'main',
  oid: hash,
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  entries: [],
  truncated: false,
  ...over,
});

describe('stashLabel', () => {
  it('reads the message and branch of a stash made with a message or without one', () => {
    expect(stashLabel('On main: 작업 중: 반쯤')).toEqual({
      branch: 'main',
      message: '작업 중: 반쯤',
    });
    expect(stashLabel('WIP on feat/x: 1a2b3c4 fix it')).toEqual({
      branch: 'feat/x',
      message: '1a2b3c4 fix it',
    });
    expect(stashLabel('On (no branch): m')).toEqual({ branch: '(no branch)', message: 'm' });
    // Made by another tool: shown as it is.
    expect(stashLabel('autostash')).toEqual({ branch: null, message: 'autostash' });
  });
});

describe('headPushed', () => {
  it('is pushed only when the upstream already has HEAD', () => {
    expect(headPushed(repo())).toBe(true);
    expect(headPushed(repo({ behind: 3 }))).toBe(true);
    expect(headPushed(repo({ ahead: 1 }))).toBe(false);
    expect(headPushed(repo({ upstream: null }))).toBe(false);
  });
});

describe('remote commands', () => {
  it('splits a remote branch at its first slash and refuses what cannot be typed', () => {
    expect(remoteDeleteCommand('origin/feat/x')).toBe('git push origin --delete feat/x');
    expect(remoteDeleteCommand('origin/a;rm')).toBeNull();
    expect(remoteDeleteCommand('origin')).toBeNull();
    expect(remoteDeleteCommand('origin/')).toBeNull();
  });
  it('pushes a tag by its full name to the upstream remote', () => {
    expect(pushRemote(repo({ upstream: 'fork/main' }))).toBe('fork');
    expect(pushRemote(repo({ upstream: null }))).toBe('origin');
    expect(tagPushCommand('origin', 'v1.0')).toBe('git push origin refs/tags/v1.0');
    expect(tagPushCommand('origin', 'v1 $(x)')).toBeNull();
  });
});

describe('ignoreChoices', () => {
  it('offers the file, its name anywhere and its extension', () => {
    expect(ignoreChoices('build/out.log')).toEqual([
      { kind: 'file', pattern: '/build/out.log' },
      { kind: 'name', pattern: 'out.log' },
      { kind: 'extension', pattern: '*.log' },
    ]);
    expect(ignoreChoices('notes.txt')).toEqual([
      { kind: 'file', pattern: '/notes.txt' },
      { kind: 'extension', pattern: '*.txt' },
    ]);
    // A dot file has no extension.
    expect(ignoreChoices('.env')).toEqual([{ kind: 'file', pattern: '/.env' }]);
  });
  it('escapes what .gitignore would read as a pattern', () => {
    expect(ignoreChoices('a/[x]*?.md').map((c) => c.pattern)).toEqual([
      '/a/\\[x]\\*\\?.md',
      '\\[x]\\*\\?.md',
      '*.md',
    ]);
    expect(ignoreChoices('d/#tmp').map((c) => c.pattern)).toEqual(['/d/#tmp', '\\#tmp']);
    expect(ignoreChoices('d/!keep').map((c) => c.pattern)).toEqual(['/d/!keep', '\\!keep']);
    expect(ignoreChoices('d/back\\slash ')[0]!.pattern).toBe('/d/back\\\\slash\\ ');
  });
});

describe('refItems', () => {
  it('a branch renames, deletes and gets a worktree, but is not deleted when current', () => {
    const actions = refActions();
    const items = refItems({ kind: 'branch', name: 'feat', current: false }, actions);
    expect(labels(items)).toEqual(['이름 바꾸기…', '삭제…', '새 작업 트리…']);
    items[2]!.run();
    expect(actions.ask).toHaveBeenCalledWith({
      kind: 'worktreeAdd',
      branch: 'feat',
      current: false,
    });
    items[1]!.run();
    expect(actions.ask).toHaveBeenCalledWith({ kind: 'branchDelete', name: 'feat', force: false });
    items[0]!.run();
    expect(actions.ask).toHaveBeenCalledWith({ kind: 'branchRename', name: 'feat' });
    const current = refItems({ kind: 'branch', name: 'main', current: true }, actions);
    expect(current[1]).toMatchObject({ disabled: true, hint: '현재 브랜치는 삭제할 수 없습니다.' });
    expect(current[0]!.disabled).toBe(false);
  });
  it('a remote branch is deleted through a confirmation with the line to type', () => {
    const actions = refActions();
    const [item] = refItems({ kind: 'remote', name: 'origin/feat' }, actions);
    expect(item).toMatchObject({ label: '원격에서 삭제…', danger: true, disabled: false });
    item!.run();
    expect(actions.ask).toHaveBeenCalledWith({
      kind: 'remoteBranchDelete',
      name: 'origin/feat',
      command: 'git push origin --delete feat',
    });
    expect(refItems({ kind: 'remote', name: 'origin/a b' }, actions)[0]!.disabled).toBe(true);
  });
  it('a tag pushes through the terminal and deletes through a confirmation', () => {
    const actions = refActions({ remote: 'fork' });
    const items = refItems({ kind: 'tag', name: 'v1' }, actions);
    expect(labels(items)).toEqual(['원격에 push (fork)', '삭제…']);
    items[0]!.run();
    expect(actions.type).toHaveBeenCalledWith('git push fork refs/tags/v1');
    items[1]!.run();
    expect(actions.ask).toHaveBeenCalledWith({ kind: 'tagDelete', name: 'v1' });
  });
  it('compares a branch, remote branch or tag with the current branch where a review opens', () => {
    const compare = vi.fn();
    const actions = refActions({ compare });
    const feat = refItems({ kind: 'branch', name: 'feat/x', current: false }, actions);
    expect(feat.at(-1)).toMatchObject({ label: '현재 브랜치와 비교', disabled: false });
    feat.at(-1)!.run();
    expect(compare).toHaveBeenLastCalledWith('refs/heads/feat/x');
    refItems({ kind: 'remote', name: 'origin/feat' }, actions).at(-1)!.run();
    expect(compare).toHaveBeenLastCalledWith('refs/remotes/origin/feat');
    refItems({ kind: 'tag', name: 'v1' }, actions).at(-1)!.run();
    expect(compare).toHaveBeenLastCalledWith('refs/tags/v1');
    const current = refItems({ kind: 'branch', name: 'main', current: true }, actions);
    expect(current.at(-1)).toMatchObject({ label: '현재 브랜치와 비교', disabled: true });
    expect(labels(refItems({ kind: 'tag', name: 'v1' }, refActions()))).not.toContain(
      '현재 브랜치와 비교',
    );
  });
  it('waits while another action runs', () => {
    const items = refItems(
      { kind: 'branch', name: 'x', current: false },
      refActions({ busy: true }),
    );
    expect(items.every((item) => item.disabled)).toBe(true);
  });
  it('a graph pill names its target; a detached HEAD has none', () => {
    expect(refTargetOf({ kind: 'branch', name: 'main', current: true })).toEqual({
      kind: 'branch',
      name: 'main',
      current: true,
    });
    expect(refTargetOf({ kind: 'tag', name: 'v1', current: false })).toEqual({
      kind: 'tag',
      name: 'v1',
    });
    expect(refTargetOf({ kind: 'head', name: 'HEAD', current: true })).toBeNull();
  });
});

describe('stashItems', () => {
  const stash: StashEntry = { index: 2, hash, time: 1, subject: 'On main: m' };
  it('shows, applies, pops and asks before deleting, naming the entry by index and hash', () => {
    const actions = { busy: false, ask: vi.fn(), apply: vi.fn(), show: vi.fn() };
    const items = stashItems(stash, actions);
    expect(labels(items)).toEqual(['내용 보기', '적용', '꺼내기', '삭제…']);
    items.forEach((item) => item.run());
    expect(actions.show).toHaveBeenCalledWith(stash);
    expect(actions.apply.mock.calls).toEqual([
      [{ kind: 'stashApply', index: 2, hash, pop: false }],
      [{ kind: 'stashApply', index: 2, hash, pop: true }],
    ]);
    expect(actions.ask).toHaveBeenCalledWith({ kind: 'stashDrop', stash });
    expect(items[3]!.danger).toBe(true);
  });
});

describe('rowManageItems', () => {
  const row = (over: Partial<GitRow>): GitRow => ({
    key: 'k',
    group: 'changes',
    path: 'src/a.ts',
    oldPath: null,
    change: 'modified',
    readable: true,
    ...over,
  });
  const actions = () => ({ busy: false, hasCommit: true, ask: vi.fn(), apply: vi.fn() });
  it('stashes a changed file alone, and a staged rename with its old name', () => {
    const act = actions();
    const [stash] = rowManageItems(row({}), act);
    expect(stash!.label).toBe('이 파일만 stash');
    stash!.run();
    expect(act.apply).toHaveBeenCalledWith({
      kind: 'stashPaths',
      paths: ['src/a.ts'],
      includeUntracked: false,
    });
    rowManageItems(row({ group: 'staged', oldPath: 'old.ts', change: 'renamed' }), act)[0]!.run();
    expect(act.apply).toHaveBeenLastCalledWith({
      kind: 'stashPaths',
      paths: ['src/a.ts', 'old.ts'],
      includeUntracked: false,
    });
  });
  it('an untracked file can also be ignored, and is stashed with untracked files', () => {
    const act = actions();
    const items = rowManageItems(row({ group: 'untracked', change: 'untracked' }), act);
    expect(labels(items)).toEqual(['이 파일만 stash', '.gitignore에 추가…']);
    items[0]!.run();
    expect(act.apply).toHaveBeenCalledWith(expect.objectContaining({ includeUntracked: true }));
    items[1]!.run();
    expect(act.ask).toHaveBeenCalledWith({ kind: 'ignore', path: 'src/a.ts' });
  });
  it('a conflict has none, and nothing can be stashed before the first commit', () => {
    expect(rowManageItems(row({ group: 'conflict', change: 'conflict' }), actions())).toEqual([]);
    const items = rowManageItems(row({ group: 'untracked' }), { ...actions(), hasCommit: false });
    expect(items.map((item) => !!item.disabled)).toEqual([true, false]);
    expect(rowManageItems(row({ readable: false }), actions())[0]!.disabled).toBe(true);
  });
});

describe('undoCommitItem', () => {
  it('asks with the head and whether it was pushed', () => {
    const ask = vi.fn();
    undoCommitItem(repo({ ahead: 0 }), false, ask).run();
    expect(ask).toHaveBeenCalledWith({ kind: 'undoCommit', head: hash, pushed: true });
    undoCommitItem(repo({ ahead: 2 }), false, ask).run();
    expect(ask).toHaveBeenLastCalledWith({ kind: 'undoCommit', head: hash, pushed: false });
    expect(undoCommitItem(repo({ oid: null }), false, ask).disabled).toBe(true);
    expect(undoCommitItem(null, false, ask).disabled).toBe(true);
  });
});

describe('deleteBranch', () => {
  const failed = (reason: 'notMerged' | 'git'): GitApplyResult => ({
    kind: 'failed',
    commands: ['git branch -d -- x'],
    reason,
    detail: 'error',
  });
  it('asks for -D only when Git refused for want of a merge, and never forces by itself', async () => {
    const ask = vi.fn();
    const run = vi.fn().mockResolvedValue(failed('notMerged'));
    expect(await deleteBranch(run, ask, 'x', false)).toBe(false);
    expect(run).toHaveBeenCalledWith({ kind: 'branchDelete', name: 'x', force: false });
    expect(ask).toHaveBeenCalledWith({ kind: 'branchDelete', name: 'x', force: true });

    ask.mockClear();
    await deleteBranch(vi.fn().mockResolvedValue(failed('git')), ask, 'x', false);
    await deleteBranch(vi.fn().mockResolvedValue(failed('notMerged')), ask, 'x', true);
    expect(ask).not.toHaveBeenCalled();
    const done = vi.fn().mockResolvedValue({ kind: 'done', commands: [] });
    expect(await deleteBranch(done, ask, 'x', true)).toBe(true);
  });
  it('a list that changed meanwhile says so', () => {
    expect(failureText({ kind: 'failed', commands: [], reason: 'changed', detail: '' })).toBe(
      '목록이 그 사이 바뀌었습니다. 새로 고친 뒤 다시 하세요.',
    );
  });
});

describe('branchPicks', () => {
  it('lists tags last, narrowed like branches', () => {
    const picks = branchPicks({ local: ['feat'], remote: ['origin/fe'] }, 'fe', ['v1', 'fe-tag']);
    expect(picks).toEqual([
      { kind: 'create', name: '' },
      { kind: 'local', name: 'feat' },
      { kind: 'remote', name: 'origin/fe' },
      { kind: 'tag', name: 'fe-tag' },
    ]);
  });
});
