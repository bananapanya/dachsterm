import { describe, expect, it } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import type { TunnelStatus } from '../features/tunnels/serverPorts';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import { blankProfile, type Profile } from '../lib/ipc';
import { LOCAL_CLUSTER, localTabProfile } from './connectionSections';
import type { Layout, LayoutNode, TabRef } from './workspaceLayout';
import { captureWorkspace, folderOf, tunnelRoute, unsavedText } from './workspaceSnapshot';

type Fake = {
  tabId: string;
  kind: TerminalSession['kind'];
  profile: Profile;
  localTarget?: { id: string; name: string; kind: 'shell' | 'wsl'; follow: 'typed' };
  files?: string;
  directory?: string;
  connectionId?: string;
};
const fake = (f: Fake) =>
  ({
    ...f,
    connectionId: f.connectionId ?? `c-${f.tabId}`,
    fileLocation: () => f.files,
    snapshot: () => ({ status: 'connected', message: '', hostKey: null, directory: f.directory }),
  }) as unknown as TerminalSession;
const profile = (id: string, more: Partial<Profile> = {}): Profile => ({
  ...blankProfile(),
  id,
  name: `name-${id}`,
  ...more,
});
const shell = {
  id: 'default-shell',
  name: 'zsh · 기본 셸',
  kind: 'shell',
  follow: 'typed',
} as const;
const session = (id: string): TabRef => ({ kind: 'session', tabId: id });
const group = (id: string, tabs: TabRef[], active = ''): LayoutNode => ({
  type: 'group',
  id,
  tabs,
  active,
});

describe('which folder a tab opens in again', () => {
  it("takes the file view's folder, then the shell's, and none where a folder cannot apply", () => {
    const ssh = profile('p');
    expect(
      folderOf(fake({ tabId: 'a', kind: 'ssh', profile: ssh, files: '/srv', directory: '/home' })),
    ).toBe('/srv');
    expect(folderOf(fake({ tabId: 'a', kind: 'ssh', profile: ssh, directory: '/home' }))).toBe(
      '/home',
    );
    expect(folderOf(fake({ tabId: 'a', kind: 'ssh', profile: ssh }))).toBeUndefined();
    for (const p of [
      profile('t', { tmuxSession: 'main' }),
      profile('k', { workspace: 'kubernetes' }),
    ])
      expect(
        folderOf(fake({ tabId: 'a', kind: 'ssh', profile: p, files: '/srv' })),
      ).toBeUndefined();
    for (const kind of ['ftp', 'telnet', 'serial', 'pod'] as const)
      expect(folderOf(fake({ tabId: 'a', kind, profile: ssh, files: '/srv' }))).toBeUndefined();
    const cluster = localTabProfile(shell, LOCAL_CLUSTER);
    expect(
      folderOf(
        fake({ tabId: 'a', kind: 'local', profile: cluster, localTarget: shell, files: '/tmp' }),
      ),
    ).toBeUndefined();
    expect(
      folderOf(fake({ tabId: 'a', kind: 'ssh', profile: ssh, files: '/a\nrm -rf /' })),
    ).toBeUndefined();
  });
});

describe('capturing the window as a workspace', () => {
  const sessions = [
    fake({ tabId: 's1', kind: 'ssh', profile: profile('p1'), files: '/srv/app' }),
    fake({
      tabId: 's2',
      kind: 'local',
      profile: localTabProfile(shell),
      localTarget: shell,
      directory: '/Users/me',
    }),
    fake({
      tabId: 's3',
      kind: 'local',
      profile: localTabProfile(shell, LOCAL_CLUSTER),
      localTarget: shell,
    }),
    fake({ tabId: 's4', kind: 'pod', profile: profile('pod') }),
    fake({ tabId: 's5', kind: 'serial', profile: profile('p5') }),
  ];
  const layout: Layout = {
    root: {
      type: 'split',
      dir: 'row',
      sizes: [0.25, 0.25, 0.5],
      children: [
        group('g1', [session('s1'), { kind: 'file', id: 'f' }, session('s2')], 'session:s2'),
        group('g2', [
          session('s4'),
          { kind: 'game', id: 'survivor' },
          { kind: 'tool', id: 'search' },
        ]),
        group('g3', [session('s3'), session('s5'), { kind: 'review', id: 'r' }], 'session:s5'),
      ],
    },
    focused: 'g3',
  };

  it('keeps terminal tabs by ID in their groups, drops a group left empty, and counts the rest', () => {
    const capture = captureWorkspace(layout, { sessions });
    expect(capture.data).toEqual({
      v: 2,
      root: {
        type: 'split',
        dir: 'row',
        sizes: [0.3333, 0.6667],
        children: [
          {
            type: 'group',
            active: 1,
            tabs: [
              { kind: 'saved', profileId: 'p1', label: 'name-p1', folder: '/srv/app' },
              {
                kind: 'local',
                targetId: 'default-shell',
                label: 'zsh · 기본 셸',
                folder: '/Users/me',
              },
            ],
          },
          {
            type: 'group',
            active: 1,
            tabs: [
              { kind: 'local', targetId: 'default-shell', label: 'zsh · 기본 셸', cluster: true },
              { kind: 'saved', profileId: 'p5', label: 'name-p5' },
            ],
          },
        ],
      },
      focused: 1,
      tunnels: [],
      folders: [],
    });
    expect(capture.unsaved).toEqual({ file: 1, pod: 1, game: 1, tool: 1, review: 1 });
    expect(unsavedText(capture)).toBe(
      '저장하지 않는 탭: 파드 셸 1개 · 파일 1개 · 변경 검토 1개 · 도구 1개 · 게임 1개',
    );
  });

  it('turns a split left with one child into that child, and has nothing to save without tabs', () => {
    const one: Layout = {
      root: {
        type: 'split',
        dir: 'column',
        sizes: [0.5, 0.5],
        children: [group('a', [session('s1')]), group('b', [{ kind: 'preview' }])],
      },
      focused: 'b',
    };
    const capture = captureWorkspace(one, { sessions });
    expect(capture.data?.root).toEqual({
      type: 'group',
      active: 0,
      tabs: [expect.objectContaining({ profileId: 'p1' })],
    });
    expect(capture.data?.focused).toBe(0);
    const none = captureWorkspace(
      { root: group('x', [{ kind: 'game', id: 'survivor' }]), focused: 'x' },
      { sessions },
    );
    expect(none.data).toBeNull();
  });

  it('keeps chats only when chats are given, with their place, folder and program', () => {
    const chatLayout: Layout = {
      root: group('g', [
        { kind: 'chat', id: 'c1' },
        { kind: 'chat', id: 'c2' },
      ]),
      focused: 'g',
    };
    expect(captureWorkspace(chatLayout, { sessions }).unsaved).toEqual({ chat: 2 });
    const chat = (id: string) =>
      id === 'c1'
        ? {
            kind: 'ssh' as const,
            profileId: 'p1',
            folder: '/srv',
            program: 'claude' as const,
            label: 'prod',
          }
        : { kind: 'local' as const, folder: '', program: 'codex' as const, label: '이 PC' };
    expect(captureWorkspace(chatLayout, { sessions, chat }).tabs).toEqual([
      {
        kind: 'chat',
        place: { kind: 'ssh', profileId: 'p1' },
        label: 'prod',
        folder: '/srv',
        program: 'claude',
      },
      { kind: 'chat', place: { kind: 'local' }, label: '이 PC', folder: '', program: 'codex' },
    ]);
  });

  it("keeps a terminal tab's agent where one can be typed again, and a chat's history entry", () => {
    const agent = { program: 'claude' as const, session: '0b6c1f2e-8d3a-4c5b-9e7f-1a2b3c4d5e6f' };
    const agents = captureWorkspace(layout, { sessions, agent: () => agent });
    const [first, second] = agents.data!.root.type === 'split' ? agents.data!.root.children : [];
    // SSH and this PC's shell keep it; a cluster tab and a serial line never had a shell to type to.
    expect(first.type === 'group' && first.tabs.map((t) => 'agent' in t && t.agent)).toEqual([
      agent,
      agent,
    ]);
    expect(second.type === 'group' && second.tabs.some((t) => 'agent' in t)).toBe(false);
    const chat = () => ({
      kind: 'local' as const,
      folder: '/w',
      program: 'claude' as const,
      label: '이 PC',
      history: 'h1',
    });
    const chatLayout: Layout = { root: group('g', [{ kind: 'chat', id: 'c' }]), focused: 'g' };
    expect(captureWorkspace(chatLayout, { sessions, chat }).tabs).toEqual([
      expect.objectContaining({ kind: 'chat', history: 'h1' }),
    ]);
  });

  it('keeps the folder a restored tab was saved with until the tab knows its own', () => {
    const fresh = fake({ tabId: 'n', kind: 'ssh', profile: profile('p9') });
    const known = fake({ tabId: 'k', kind: 'ssh', profile: profile('p8'), directory: '/now' });
    const tmux = fake({ tabId: 't', kind: 'ssh', profile: profile('p7', { tmuxSession: 'main' }) });
    const capture = captureWorkspace(
      { root: group('g', [session('n'), session('k'), session('t')]), focused: 'g' },
      { sessions: [fresh, known, tmux], folder: () => '/saved' },
    );
    expect(capture.tabs.map((t) => (t.kind === 'saved' ? t.folder : null))).toEqual([
      '/saved',
      '/now',
      undefined,
    ]);
  });

  it('keeps at most 64 tabs', () => {
    const many = Array.from({ length: 70 }, (_, i) =>
      fake({ tabId: `t${i}`, kind: 'ssh', profile: profile(`p${i}`) }),
    );
    const capture = captureWorkspace(
      {
        root: group(
          'g',
          many.map((s) => session(s.tabId)),
        ),
        focused: 'g',
      },
      { sessions: many },
    );
    expect(capture.tabs).toHaveLength(64);
    expect(capture.overflow).toBe(6);
  });

  it('offers the saved tunnels running on kept SSH tabs, apart from the ones that start anyway', () => {
    const config = (id: string, more: Partial<TunnelConfig> = {}): TunnelConfig => ({
      id,
      profileId: 'p1',
      name: `t-${id}`,
      kind: 'local',
      port: 8080,
      host: 'db',
      targetPort: 5432,
      autoStart: false,
      ...more,
    });
    const configs = [
      config('a'),
      config('b', { autoStart: true }),
      config('c'),
      config('d', { profileId: 'other' }),
      config('e'),
    ];
    const status = (id: string, state = 'running', connectionId = 'c-s1') =>
      ({ id: `${connectionId}:${id}`, connectionId, status: state }) as TunnelStatus;
    const tunnels = [
      status('a'),
      status('b'),
      status('c', 'stopped'),
      status('d', 'running', 'c-other'),
      status('e', 'running', 'c-elsewhere'),
      status('temp-1'),
    ];
    const capture = captureWorkspace(layout, { sessions }, { tunnels, configs });
    expect(capture.tunnels.map((t) => t.config.id)).toEqual(['a']);
    expect(capture.autoStart.map((t) => t.config.id)).toEqual(['b']);
    expect(tunnelRoute(configs[0])).toBe('내 PC 8080 → db:5432');
    expect(tunnelRoute({ ...configs[0], kind: 'remote' })).toBe('서버 8080 → db:5432');
    expect(tunnelRoute({ ...configs[0], kind: 'dynamic' })).toBe('SOCKS5 8080');
  });
});
