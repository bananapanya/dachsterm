// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import { setLocale } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { onSettingsRequest } from '../lib/settingsRequest';
import type { ActionContext } from './actionCatalog';
import { paletteItems, type PaletteSources } from './paletteItems';
import {
  inScope,
  matchScore,
  paletteGroupLabel,
  queryWords,
  readQuery,
  readRecent,
  rememberRecent,
  searchPalette,
  type PaletteItem,
} from './paletteSearch';
import type { Layout } from './workspaceLayout';

const item = (id: string, title: string, group: PaletteItem['group'], detail?: string) =>
  ({ id, title, group, detail, run: () => {} }) satisfies PaletteItem;

const items = [
  item('tab:a', 'web-01', 'openTabs'),
  item('profile:1', 'web-01', 'connection', 'deploy@10.0.0.1'),
  item('profile:2', 'db-main', 'connection', 'root@db.example'),
  item('action:terminal.local', '로컬 터미널', 'connection'),
  item('action:terminal.search', '터미널 검색', 'terminal'),
  item('action:tool.tunnels', '터널', 'tools'),
  item('settings:terminal', '설정 › 터미널', 'settings'),
];
const titles = (query: string, recent: string[] = []) =>
  searchPalette(items, query, recent).map((s) => [s.title, s.items.map((i) => i.id)]);

describe('palette search', () => {
  it('lists every heading in order when the query is empty, recent picks first', () => {
    expect(titles('')).toEqual([
      ['열린 탭', ['tab:a']],
      ['연결', ['profile:1', 'profile:2', 'action:terminal.local']],
      ['터미널', ['action:terminal.search']],
      ['도구', ['action:tool.tunnels']],
      ['설정', ['settings:terminal']],
    ]);
    const [first, second] = titles('', ['settings:terminal', 'missing', 'profile:2']);
    expect(first).toEqual(['최근', ['settings:terminal', 'profile:2']]);
    // A recent pick shows once, under 최근.
    expect(second).toEqual(['열린 탭', ['tab:a']]);
    expect(titles('', ['settings:terminal']).flatMap(([, ids]) => ids)).toHaveLength(items.length);
  });

  it('needs every word, in the title, the detail or the heading', () => {
    expect(titles('db root')).toEqual([['연결', ['profile:2']]]);
    expect(titles('설정 터미널')).toEqual([['설정', ['settings:terminal']]]);
    expect(titles('터미널 nothing')).toEqual([]);
    // Case and Unicode form do not matter: a Mac file name can arrive in NFD.
    expect(titles('DB-MAIN')).toEqual([['연결', ['profile:2']]]);
    expect(queryWords('터미널'.normalize('NFD'))).toEqual(['터미널']);
  });

  it('puts a title match above a detail match, and a title that starts with it first', () => {
    const found = searchPalette(items, '터미널', []).flatMap((s) => s.items.map((i) => i.id));
    expect(found).toEqual(['action:terminal.search', 'action:terminal.local', 'settings:terminal']);
    expect(matchScore(items[1], ['10.0.0'])).toBe(1);
    expect(matchScore(items[1], ['web'])).toBe(3);
    expect(matchScore(items[1], ['web', 'x'])).toBe(-1);
  });

  it('lets a recent pick win a tie and groups each heading where its best item is', () => {
    expect(titles('web')).toEqual([
      ['열린 탭', ['tab:a']],
      ['연결', ['profile:1']],
    ]);
    expect(titles('web', ['profile:1'])).toEqual([
      ['연결', ['profile:1']],
      ['열린 탭', ['tab:a']],
    ]);
  });
});

describe('search scopes', () => {
  it('reads the scope from the first letter', () => {
    expect(readQuery('web')).toEqual({ scope: 'all', text: 'web' });
    expect(readQuery('>  터널 ')).toEqual({ scope: 'commands', text: '터널' });
    expect(readQuery(' @db')).toEqual({ scope: 'connections', text: 'db' });
    expect(readQuery('#')).toEqual({ scope: 'tabs', text: '' });
    expect(readQuery('/etc/hosts')).toEqual({ scope: 'name', text: 'etc/hosts' });
    expect(readQuery('%TODO')).toEqual({ scope: 'content', text: 'TODO' });
    // Only the first letter names one.
    expect(readQuery('deploy@web')).toEqual({ scope: 'all', text: 'deploy@web' });
  });

  it('lists an item in its own scope, and anything else as a command', () => {
    const tab = { ...items[0], scope: 'tabs' } satisfies PaletteItem;
    expect(inScope(tab, 'tabs')).toBe(true);
    expect(inScope(tab, 'commands')).toBe(false);
    expect(inScope(items[5], 'commands')).toBe(true);
    expect(inScope(tab, 'all') && inScope(items[5], 'all')).toBe(true);
  });

  it('leaves out what cannot run until it is searched for', () => {
    const blocked = { ...items[5], blocked: '이유' } satisfies PaletteItem;
    const ids = (query: string, show?: boolean) =>
      searchPalette([blocked], query, [], show).flatMap((s) => s.items.map((i) => i.id));
    expect(ids('')).toEqual([]);
    expect(ids('', true)).toEqual([blocked.id]);
    expect(ids('터널')).toEqual([blocked.id]);
  });

  it('finds by initial consonants, and by words the list does not show', () => {
    expect(titles('ㅌㄴ')).toEqual([['도구', ['action:tool.tunnels']]]);
    const named = { ...items[5], words: 'Tunnels' } satisfies PaletteItem;
    expect(matchScore(named, ['tunnel'])).toBe(1);
  });
});

describe('the server heading', () => {
  const server = (id: string, title: string) =>
    ({
      ...item(`server:${id}`, title, 'server'),
      heading: '이 서버 · prod-web',
    }) satisfies PaletteItem;
  const withServer = [
    server('files', '파일 보기'),
    server('review', '변경 검토'),
    item('action:tab.review', '변경 검토', 'tools'),
    ...items,
  ];
  const sections = (query: string, recent: string[] = []) =>
    searchPalette(withServer, query, recent).map((s) => [
      s.label ?? s.title,
      s.items.map((i) => i.id),
    ]);

  it('comes first with no query, above the recent picks, and keeps its items to itself', () => {
    const [first, second] = sections('', ['server:review', 'settings:terminal']);
    expect(first).toEqual(['이 서버 · prod-web', ['server:files', 'server:review']]);
    expect(second).toEqual(['최근', ['settings:terminal']]);
  });

  it('wins a tie with the same words elsewhere, and is found by the server name', () => {
    expect(sections('변경 검토')).toEqual([
      ['이 서버 · prod-web', ['server:review']],
      ['도구', ['action:tab.review']],
    ]);
    // A recent pick still breaks a tie first.
    expect(sections('변경 검토', ['action:tab.review'])[0][0]).toBe('도구');
    expect(sections('prod 파일')).toEqual([['이 서버 · prod-web', ['server:files']]]);
  });
});

describe('palette recent picks', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps the newest first, without repeats, and reads back only valid ids', () => {
    let recent = readRecent();
    expect(recent).toEqual([]);
    recent = rememberRecent('a', recent);
    recent = rememberRecent('b', recent);
    recent = rememberRecent('a', recent);
    expect(readRecent()).toEqual(['a', 'b']);
    for (let i = 0; i < 30; i++) recent = rememberRecent(`x${i}`, recent);
    expect(readRecent()).toHaveLength(20);
    localStorage.setItem(
      'dachsterm.palette.recent',
      JSON.stringify(['ok', 3, '', null, 'x'.repeat(301)]),
    );
    expect(readRecent()).toEqual(['ok']);
    localStorage.setItem('dachsterm.palette.recent', '{broken');
    expect(readRecent()).toEqual([]);
    localStorage.setItem('dachsterm.palette.recent', '{"a":1}');
    expect(readRecent()).toEqual([]);
  });

  it('works without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readRecent()).toEqual([]);
    expect(rememberRecent('a', [])).toEqual(['a']);
  });
});

describe('palette items', () => {
  const profile = { id: 'p1', name: 'web-01', host: '10.0.0.1', username: 'deploy' } as Profile;
  const session = { tabId: 't1', kind: 'ssh', profile } as unknown as TerminalSession;
  const layout: Layout = {
    root: {
      type: 'group',
      id: 'g',
      tabs: [
        { kind: 'session', tabId: 't1' },
        { kind: 'tool', id: 'portOpen' },
        { kind: 'game', id: 'snake' },
        { kind: 'chat', id: 'gone' },
      ],
      active: 'session:t1',
    },
    focused: 'g',
  } as Layout;
  const setup = (change = (sources: PaletteSources) => sources) => {
    const calls: string[] = [];
    const context = {
      narrow: false,
      selected: undefined,
      workspace: {
        layout,
        groupCount: 1,
        focusedGroup: { id: 'g', active: 'session:t1' },
        open: (tab: { kind: string }) => calls.push(`open:${tab.kind}`),
        preset: (preset: string) => calls.push(`preset:${preset}`),
      },
      open: { settings: () => calls.push('settings') },
      tool: (id: string) => calls.push(`tool:${id}`),
      game: (id: string) => calls.push(`game:${id}`),
      arranged: () => calls.push('arranged'),
    } as unknown as ActionContext;
    const sources: PaletteSources = {
      profiles: [profile],
      connect: (p) => calls.push(`connect:${p.id}`),
      locals: [{ id: 'zsh', name: 'zsh', kind: 'shell', follow: 'none' }],
      openLocal: (t) => calls.push(`local:${t.id}`),
      sessions: [session],
      tabTitle: (key) => (key === 'tool:portOpen' ? '포트 개통' : undefined),
      chats: [],
      openSnippet: (id) => calls.push(`snippet:${id}`),
    };
    const snippets = [
      { id: 's1', name: '디스크', description: '', body: 'df -h', group: '점검', tags: '' },
    ];
    return { calls, list: paletteItems(context, change(sources), snippets) };
  };
  const byId = (list: PaletteItem[], id: string) => list.find((i) => i.id === id)!;

  it('lists open tabs by their header, and skips one whose owner is gone', () => {
    const { list } = setup();
    const tabs = list.filter((i) => i.group === 'openTabs');
    expect(tabs.map((i) => i.title)).toEqual(['web-01', '포트 개통', '스네이크']);
  });

  it('runs each kind through the same path as its own menu', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const { calls, list } = setup();
    byId(list, 'profile:p1').run();
    byId(list, 'local:zsh').run();
    byId(list, 'tab:session:t1').run();
    byId(list, 'snippet:s1').run();
    byId(list, 'action:tool.portUse').run();
    byId(list, 'action:game.mines').run();
    expect(calls).toEqual([
      'connect:p1',
      'local:zsh',
      'open:session',
      'snippet:s1',
      'tool:portUse',
      'game:mines',
    ]);
    const asked: string[] = [];
    const stop = onSettingsRequest((request) => asked.push(request.section));
    byId(list, 'settings:git').run();
    stop();
    expect(asked).toEqual(['git']);
    expect(byId(list, 'profile:p1').detail).toBe('deploy@10.0.0.1');
    vi.unstubAllGlobals();
  });

  it('lists the focused tab menu without what the catalog has or the menu greys out', () => {
    const closed = vi.fn();
    const { list } = setup((sources) => ({
      ...sources,
      currentTab: () => [
        { command: 'search', label: '터미널 검색', run: () => {} },
        { command: 'closeOthers', label: '다른 탭 닫기', disabled: true, run: () => {} },
        { command: 'close', label: '탭 닫기', run: closed },
      ],
    }));
    const own = list.filter((i) => i.group === 'currentTab');
    expect(own.map((i) => [i.title, i.heading])).toEqual([['탭 닫기', '이 탭 · web-01']]);
    own[0].run();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('shows why an action cannot run, and leaves the palette itself out', () => {
    const { list } = setup();
    expect(list.some((i) => i.id === 'action:app.palette')).toBe(false);
    expect(byId(list, 'action:terminal.search').blocked).toBeTruthy();
    expect(byId(list, 'action:layout.single').blocked).toBe('나뉜 칸이 없습니다.');
    expect(byId(list, 'action:layout.columns').blocked).toBeNull();
    expect(byId(list, 'action:tool.tunnels').keys).toMatch(/Shift\+U|⇧U/);
  });

  it('lists and finds the English words when the display language is English', () => {
    setLocale('en');
    try {
      const { list } = setup();
      expect(byId(list, 'settings:git').title).toBe('Settings › Git');
      expect(byId(list, 'local:zsh').detail).toBe('Local shell');
      expect(searchPalette(list, '', []).map((s) => s.title)).toContain('Open tabs');
      const [split] = searchPalette(list, 'split right', []);
      expect(split.items[0].id).toBe('action:tab.splitRight');
      // The heading is searched in the same language as the titles.
      expect(paletteGroupLabel('game')).toBe('Games');
      const games = searchPalette(list, 'games chess', []).flatMap((s) => s.items.map((i) => i.id));
      expect(games).toEqual(['action:game.chess']);
    } finally {
      setLocale('ko');
    }
  });
});
