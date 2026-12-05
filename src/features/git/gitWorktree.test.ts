import { describe, expect, it, vi } from 'vitest';
import type { RunningAgent } from '../../lib/agentSessions';
import {
  addWorktreeItem,
  agentsWithin,
  branchMerged,
  comparablePath,
  defaultWorktreePath,
  freeBranches,
  isWithin,
  removeBlocks,
  removeBlockText,
  worktreeItems,
  worktreeRows,
  type WorktreeCheck,
  type WorktreeLinks,
  type WorktreeRow,
  type WorktreeState,
} from './gitWorktree';
import { failureText } from './gitWrite';

const state = (path: string, over: Partial<WorktreeState> = {}): WorktreeState => ({
  path,
  branch: 'feat',
  main: false,
  current: false,
  locked: false,
  prunable: false,
  changes: 0,
  ahead: 0,
  behind: 0,
  ...over,
});
const row = (path: string, over: Partial<WorktreeRow> = {}): WorktreeRow => ({
  ...state(path),
  name: path.split('/').pop()!,
  agents: [],
  ...over,
});
const agent = (name: string, cwd: string | null, machine = 'local'): RunningAgent => ({
  key: `${machine}/${name}`,
  machine,
  sessionId: `id-${name}`,
  name,
  cwd,
});
const clean: WorktreeCheck = { changes: 0, links: [], linkCount: 0, linkError: null };
const labels = (items: { label: string }[]) => items.map((item) => item.label);

describe('paths', () => {
  it('compares this PC Windows folders without case and with either slash', () => {
    expect(comparablePath('E:\\Work\\App\\', 'windows')).toBe('e:/work/app');
    expect(comparablePath('/e/Work/app', 'windows')).toBe('e:/work/app');
    expect(comparablePath('/srv/App/', 'posix')).toBe('/srv/App');
    expect(comparablePath('/', 'posix')).toBe('/');
    expect(isWithin('E:\\work\\app-feat\\src', 'E:/Work/app-feat', 'windows')).toBe(true);
    expect(isWithin('/e/work/app-feat', 'E:/Work/app-feat', 'windows')).toBe(true);
    expect(isWithin('/srv/App/x', '/srv/app', 'posix')).toBe(false);
  });
  it('a sibling that starts with the same name is not inside', () => {
    expect(isWithin('/srv/app-feat', '/srv/app', 'posix')).toBe(false);
    expect(isWithin('E:/w/app-feat', 'E:/w/app', 'windows')).toBe(false);
    expect(isWithin('/srv/app', '/srv/app', 'posix')).toBe(true);
  });
  it('a new worktree goes beside the repository, named by its branch', () => {
    expect(defaultWorktreePath('E:/src/app', 'feat/x')).toBe('E:/src/app-feat-x');
    expect(defaultWorktreePath('/srv/app/', ' fix bug ')).toBe('/srv/app-fix-bug');
    expect(defaultWorktreePath('C:\\src\\app', 'a:b')).toBe('C:\\src\\app-a-b');
    expect(defaultWorktreePath('/srv/app', '')).toBe('');
  });
});

describe('worktreeRows', () => {
  const list = {
    worktrees: [
      state('E:/src/app', { main: true, current: true }),
      state('E:/src/app/.claude/worktrees/x'),
      state('E:/src/app-feat'),
    ],
  };
  it('each session belongs to the innermost worktree of its own machine', () => {
    const rows = worktreeRows(
      list,
      [
        agent('top', 'E:\\src\\app\\src'),
        agent('nested', 'e:\\src\\app\\.claude\\worktrees\\x'),
        agent('beside', 'E:\\src\\app-feat'),
        agent('wsl', '/mnt/e/src/app', 'wsl:Ubuntu'),
        agent('nowhere', null),
      ],
      'local',
      'windows',
    );
    expect(rows.map((r) => [r.name, r.agents.map((a) => a.name)])).toEqual([
      ['app', ['top']],
      ['x', ['nested']],
      ['app-feat', ['beside']],
    ]);
  });
  it('shows no session while the monitor is not reading', () => {
    expect(worktreeRows(list, null, 'local', 'windows').every((r) => !r.agents.length)).toBe(true);
  });
  it('a delete counts every session inside, nested worktrees included', () => {
    const agents = [agent('a', '/srv/app/x'), agent('b', '/srv/app/.w/y'), agent('c', '/srv/b')];
    expect(agentsWithin(agents, 'local', '/srv/app', 'posix').map((a) => a.name)).toEqual([
      'a',
      'b',
    ]);
    expect(agentsWithin(agents, 'ssh:1', '/srv/app', 'posix')).toEqual([]);
  });
});

describe('removeBlocks', () => {
  it('a clean worktree nobody uses can go', () => {
    expect(removeBlocks(row('/srv/a'), clean, [])).toEqual([]);
  });
  it('the main worktree never goes, whatever else', () => {
    expect(removeBlocks(row('/srv/a', { main: true, changes: 3 }), clean, ['x'])).toEqual([
      { kind: 'main' },
    ]);
  });
  it('lists every reason at once', () => {
    const busy = row('/srv/a', {
      current: true,
      locked: true,
      prunable: true,
      agents: [agent('s1', '/srv/a')],
    });
    const check: WorktreeCheck = { ...clean, changes: 2, linkError: '너무 많음' };
    expect(removeBlocks(busy, check, ['서버', '로컬']).map((b) => b.kind)).toEqual([
      'current',
      'missing',
      'locked',
      'changes',
      'agents',
      'tabs',
      'links',
    ]);
    expect(removeBlockText({ kind: 'changes', count: 2 })).toBe(
      '커밋하지 않은 변경이 2개 있습니다(추적하지 않는 파일 포함).',
    );
    expect(removeBlockText({ kind: 'tabs', names: ['서버', '로컬'] })).toBe(
      '이 폴더를 연 터미널 탭이 있습니다: 서버, 로컬',
    );
  });
  it('the fresh reading wins over the row, and an unread one stops the delete', () => {
    expect(removeBlocks(row('/srv/a', { changes: 4 }), clean, [])).toEqual([]);
    expect(removeBlocks(row('/srv/a', { changes: 4 }), null, [])).toEqual([
      { kind: 'changes', count: 4 },
    ]);
    expect(removeBlocks(row('/srv/a'), { ...clean, changes: null }, [])).toEqual([
      { kind: 'unknown' },
    ]);
    expect(removeBlocks(row('/srv/a', { changes: null }), null, [])).toEqual([]);
  });
  it('offers the branch only when the viewed branch has all of it', () => {
    expect(branchMerged(state('/a', { ahead: 0, behind: 3 }))).toBe(true);
    expect(branchMerged(state('/a', { ahead: 1 }))).toBe(false);
    expect(branchMerged(state('/a', { ahead: null }))).toBe(false);
    expect(branchMerged(state('/a', { branch: null }))).toBe(false);
  });
  it('the reasons Git or the app gave after the fact say what happened', () => {
    const failed = (reason: 'exists' | 'dirty', detail: string) =>
      failureText({ kind: 'failed', commands: [], reason, detail });
    expect(failed('exists', '/srv/a-x')).toBe('그 경로에 이미 파일이나 폴더가 있습니다. /srv/a-x');
    expect(failed('dirty', '')).toBe('커밋하지 않은 변경이 있어 지우지 않았습니다.');
  });
});

describe('freeBranches', () => {
  it('leaves out branches a worktree has checked out', () => {
    expect(
      freeBranches(
        ['refs/heads/main', 'refs/heads/feat', 'refs/heads/old', 'refs/remotes/origin/x'],
        ['refs/heads/main', null, 'refs/heads/feat'],
      ),
    ).toEqual(['old']);
  });
});

describe('worktreeItems', () => {
  const links = (over: Partial<WorktreeLinks> = {}): WorktreeLinks => ({
    machine: 'local',
    style: 'posix',
    terminal: vi.fn(),
    agent: vi.fn(),
    review: vi.fn(),
    tabsWithin: () => [],
    goToSession: vi.fn(),
    ...over,
  });
  const actions = (over: Partial<WorktreeLinks> = {}) => ({
    busy: false,
    links: links(over),
    copy: vi.fn(),
    ask: vi.fn(),
  });
  it('offers what the window can do there, then the delete', () => {
    const acts = actions();
    const target = row('/srv/app-feat', { agents: [agent('s1', '/srv/app-feat')] });
    const items = worktreeItems(target, acts);
    expect(labels(items)).toEqual([
      '이 폴더에서 터미널 열기',
      '여기서 Claude Code 시작…',
      '여기서 Codex 시작…',
      '변경 검토',
      '경로 복사',
      '세션으로 이동: s1',
      '작업 트리 삭제…',
    ]);
    items.forEach((item) => item.run());
    expect(acts.links.terminal).toHaveBeenCalledWith('/srv/app-feat');
    expect(acts.links.agent).toHaveBeenCalledWith('/srv/app-feat', 'claude');
    expect(acts.links.agent).toHaveBeenCalledWith('/srv/app-feat', 'codex');
    expect(acts.links.review).toHaveBeenCalledWith('/srv/app-feat');
    expect(acts.copy).toHaveBeenCalledWith('/srv/app-feat');
    expect(acts.links.goToSession).toHaveBeenCalledWith(target.agents[0]);
    expect(acts.ask).toHaveBeenCalledWith({ kind: 'worktreeRemove', worktree: target });
    expect(items.at(-1)).toMatchObject({ danger: true, disabled: false });
  });
  it('leaves out what is not available, and the main worktree has no delete', () => {
    const acts = actions({ terminal: undefined, agent: undefined, review: undefined });
    expect(labels(worktreeItems(row('/srv/app', { main: true }), acts))).toEqual(['경로 복사']);
    expect(labels(worktreeItems(row('/srv/gone', { prunable: true }), actions()))).toEqual([
      '경로 복사',
      '작업 트리 삭제…',
    ]);
  });
  it('the viewed worktree cannot be deleted from its own view', () => {
    const items = worktreeItems(row('/srv/app-x', { current: true }), actions());
    expect(items.at(-1)).toMatchObject({
      disabled: true,
      hint: '지금 보고 있는 작업 트리는 지울 수 없습니다.',
    });
  });
  it('a new worktree starts from a branch, or from the current commit for the checked-out one', () => {
    const ask = vi.fn();
    addWorktreeItem(ask, false, { name: 'main', current: true }).run();
    expect(ask).toHaveBeenCalledWith({ kind: 'worktreeAdd', branch: 'main', current: true });
    addWorktreeItem(ask, false).run();
    expect(ask).toHaveBeenCalledWith({
      kind: 'worktreeAdd',
      branch: undefined,
      current: undefined,
    });
    expect(addWorktreeItem(ask, true).disabled).toBe(true);
  });
});
