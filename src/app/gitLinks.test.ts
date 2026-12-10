// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import { diskOf, gitLinks, monitorMachine, pathStyleOf, tabsWithin } from './gitLinks';
import { reviewable } from './useReviewTabs';

type Fake = {
  kind: 'ssh' | 'local' | 'pod';
  name?: string;
  connectionId?: string;
  host?: string;
  directory?: string | null;
  target?: { id: string; kind: 'shell' | 'wsl' };
  agentSession?: string;
  tmux?: string;
};

const tab = (fake: Fake) =>
  ({
    kind: fake.kind,
    connectionId: fake.connectionId ?? 'c1',
    tabId: `tab-${fake.name}`,
    profile: {
      id: `p-${fake.name}`,
      name: fake.name ?? 'tab',
      host: fake.host ?? 'srv',
      port: 22,
      username: 'me',
      tmuxSession: fake.tmux ?? null,
      workspace: null,
    },
    localTarget: fake.target,
    snapshot: () => ({ status: 'connected', directory: fake.directory ?? null }),
    programStatus: {
      agentSession: () =>
        fake.agentSession ? { program: 'claude', sessionId: fake.agentSession } : null,
    },
  }) as unknown as TerminalSession;

describe('machines', () => {
  it('names a tab the way the agent monitor does', () => {
    expect(monitorMachine(tab({ kind: 'ssh', connectionId: 'x' }))).toBe('ssh:x');
    expect(monitorMachine(tab({ kind: 'local', target: { id: 'pwsh', kind: 'shell' } }))).toBe(
      'local',
    );
    expect(monitorMachine(tab({ kind: 'local', target: { id: 'wsl:U', kind: 'wsl' } }))).toBe(
      'wsl:U',
    );
    expect(monitorMachine(tab({ kind: 'pod' }))).toBe(null);
  });
  it('two SSH tabs of one account on one server share a disk', () => {
    const a = tab({ kind: 'ssh', connectionId: 'a', name: 'a' });
    const b = tab({ kind: 'ssh', connectionId: 'b', name: 'b' });
    expect(diskOf(a)).toBe(diskOf(b));
    expect(diskOf(tab({ kind: 'ssh', host: 'other' }))).not.toBe(diskOf(a));
  });
  it('only this PC own shells use Windows paths', () => {
    expect(pathStyleOf(tab({ kind: 'local', target: { id: 'cmd', kind: 'shell' } }))).toBe(
      navigator.userAgent.includes('Mac') ? 'posix' : 'windows',
    );
    expect(pathStyleOf(tab({ kind: 'local', target: { id: 'wsl:U', kind: 'wsl' } }))).toBe('posix');
    expect(pathStyleOf(tab({ kind: 'ssh' }))).toBe('posix');
  });
});

describe('tabsWithin', () => {
  it('finds the tabs of the same disk whose shell is in the folder', () => {
    const view = tab({ kind: 'ssh', name: 'view', directory: '/srv/app' });
    const tabs = [
      view,
      tab({ kind: 'ssh', name: 'in', connectionId: 'c2', directory: '/srv/app-feat/src' }),
      tab({ kind: 'ssh', name: 'in', connectionId: 'c3', directory: '/srv/app-feat' }),
      tab({ kind: 'ssh', name: 'other server', host: 'b', directory: '/srv/app-feat' }),
      tab({ kind: 'ssh', name: 'beside', directory: '/srv/app-feature' }),
      tab({ kind: 'local', name: 'pc', target: { id: 'x', kind: 'shell' }, directory: '/srv' }),
    ];
    expect(tabsWithin(tabs, view, '/srv/app-feat')).toEqual(['in']);
  });
});

describe('gitLinks', () => {
  const deps = (tabs: TerminalSession[]) => ({
    tabs,
    reviews: { open: vi.fn() },
    agent: { here: vi.fn() },
    workspace: { open: vi.fn() },
    tools: { open: vi.fn() },
    savedProfile: (t: TerminalSession) => t.profile,
  });
  const terminal = { openHere: vi.fn(), insertPath: vi.fn(), openOnPc: vi.fn() };
  it('opens a terminal, an agent or a review in the worktree on the view tab machine', () => {
    const view = tab({ kind: 'ssh', name: 'view', directory: '/srv/app' });
    const d = deps([view]);
    const links = gitLinks(d).worktrees(view, terminal);
    expect(links.machine).toBe('ssh:c1');
    links.terminal!('/srv/app-x');
    expect(terminal.openHere).toHaveBeenCalledWith(view, '/srv/app-x');
    links.agent!('/srv/app-x', 'codex');
    expect(d.agent.here).toHaveBeenCalledWith(
      { kind: 'saved', profile: view.profile },
      view,
      'codex',
      undefined,
      '/srv/app-x',
    );
    links.review!('/srv/app-x');
    expect(d.reviews.open).toHaveBeenCalledWith(view, '/srv/app-x');
  });
  it('a tab that only attaches to tmux cannot start elsewhere', () => {
    const tmux = tab({ kind: 'ssh', tmux: 'main', directory: '/srv/app' });
    const links = gitLinks(deps([tmux])).worktrees(tmux, terminal);
    expect(links.terminal).toBeUndefined();
    expect(links.agent).toBeUndefined();
  });
  it('this PC and WSL tabs open the review too, of the working tree or of two revisions', () => {
    for (const target of [
      { id: 'x', kind: 'shell' },
      { id: 'wsl:U', kind: 'wsl' },
    ] as const) {
      const local = tab({ kind: 'local', target, directory: 'C:/a' });
      const d = deps([local]);
      gitLinks(d).worktrees(local, terminal).review!('C:/a-x');
      expect(d.reviews.open).toHaveBeenLastCalledWith(local, 'C:/a-x');
      const review = gitLinks(d).review(local)!;
      review();
      expect(d.reviews.open).toHaveBeenLastCalledWith(local, undefined, undefined);
      review({ kind: 'refs', left: 'HEAD', right: 'refs/heads/feat' });
      expect(d.reviews.open).toHaveBeenLastCalledWith(local, undefined, {
        kind: 'refs',
        left: 'HEAD',
        right: 'refs/heads/feat',
      });
    }
    const pod = tab({ kind: 'pod', directory: '/app' });
    expect(gitLinks(deps([pod])).review(pod)).toBeUndefined();
  });
  it('goes to the tab the session runs in, or to the monitor', () => {
    const view = tab({ kind: 'local', name: 'view', target: { id: 'x', kind: 'shell' } });
    const running = tab({ kind: 'local', name: 'run', agentSession: 's1' });
    const d = deps([view, running]);
    const links = gitLinks(d).worktrees(view, terminal);
    const session = { key: 'local/s1', machine: 'local', sessionId: 's1', name: 'n', cwd: null };
    links.goToSession(session);
    expect(d.workspace.open).toHaveBeenCalledWith({ kind: 'session', tabId: 'tab-run' });
    links.goToSession({ ...session, sessionId: 's2' });
    expect(d.tools.open).toHaveBeenCalledWith('agentMonitor');
  });
});

describe('reviewable', () => {
  it('is null where Git cannot run, and false until the shell is connected in a folder', () => {
    expect(reviewable(tab({ kind: 'ssh', directory: '/srv' }))).toBe(true);
    const shell = { id: 'pwsh', kind: 'shell' } as const;
    expect(reviewable(tab({ kind: 'local', target: shell, directory: 'C:/a' }))).toBe(true);
    const wsl = { id: 'wsl:U', kind: 'wsl' } as const;
    expect(reviewable(tab({ kind: 'local', target: wsl, directory: null }))).toBe(false);
    expect(reviewable(tab({ kind: 'pod', directory: '/srv' }))).toBeNull();
    const ftp = { ...tab({ kind: 'ssh', directory: '/srv' }), kind: 'ftp' } as TerminalSession;
    expect(reviewable(ftp)).toBeNull();
    expect(reviewable(undefined)).toBeNull();
  });
});
