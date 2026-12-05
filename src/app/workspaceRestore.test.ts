import { describe, expect, it } from 'vitest';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import { blankProfile, type Profile } from '../lib/ipc';
import { groups, type Layout, type LayoutNode, type TabRef } from './workspaceLayout';
import {
  agentTabs,
  openIn,
  restorePlan,
  restoreShape,
  seat,
  skippedCount,
  skippedLines,
  type PlanSources,
  type Slot,
} from './workspaceRestore';
import type { SavedNode, SavedTab, SavedWorkspace } from './workspaceSnapshot';

const profile = (id: string, more: Partial<Profile> = {}): Profile => ({
  ...blankProfile(),
  id,
  name: `name-${id}`,
  ...more,
});
const shell: LocalTarget = { id: 'pwsh', name: 'PowerShell 7', kind: 'shell', follow: 'typed' };
const config = (id: string, profileId = 'p1'): TunnelConfig => ({
  id,
  profileId,
  name: `t-${id}`,
  kind: 'local',
  port: 8080,
  host: 'db',
  targetPort: 5432,
  autoStart: false,
});
const saved = (id: string, folder?: string): Extract<SavedTab, { kind: 'saved' }> => ({
  kind: 'saved',
  profileId: id,
  label: `saved-${id}`,
  ...(folder ? { folder } : {}),
});
const group = (tabs: SavedTab[], active = 0): SavedNode => ({ type: 'group', tabs, active });
const workspace = (root: SavedNode, more: Partial<SavedWorkspace> = {}): SavedWorkspace => ({
  v: 1,
  root,
  focused: 0,
  tunnels: [],
  folders: [],
  ...more,
});
const sources = (more: Partial<PlanSources> = {}): PlanSources => ({
  profiles: [profile('p1'), profile('p2'), profile('s1', { protocol: 'serial' })],
  locals: [shell],
  open: new Set(),
  configs: [config('t1'), config('t2', 'p2'), config('t3', 'gone')],
  ...more,
});
const ids = () => {
  let n = 0;
  return () => `g${++n}`;
};

describe('planning a restore', () => {
  it('leaves out what no longer exists, naming it, and keeps the rest in saved order', () => {
    const data = workspace(
      {
        type: 'split',
        dir: 'row',
        sizes: [1, 3],
        children: [
          group([saved('p1', '/srv'), saved('deleted'), { ...saved('s1') }], 2),
          group([
            { kind: 'local', targetId: 'pwsh', label: 'pwsh', folder: 'C:\\work' },
            { kind: 'local', targetId: 'wsl:Gone', label: 'Gone' },
            {
              kind: 'chat',
              place: { kind: 'ssh', profileId: 'p1' },
              label: 'prod',
              folder: '/srv',
              program: 'claude',
            },
            { kind: 'chat', place: { kind: 'local' }, label: 'pc', folder: '', program: 'other' },
            {
              kind: 'chat',
              place: { kind: 'ssh', profileId: 'deleted' },
              label: 'old chat',
              folder: '',
              program: 'codex',
            },
          ]),
        ],
      },
      { focused: 1, tunnels: ['t1', 't2', 't3', 'missing'] },
    );
    const plan = restorePlan(data, sources({ open: new Set(['s1']) }), ids());
    expect(plan.tabs.map((t) => [t.kind, t.label, t.slot])).toEqual([
      // The serial tab that showed is left out, so the first kept tab shows.
      ['saved', 'name-p1', { groupId: 'g1', order: 0, active: true }],
      ['local', 'pwsh', { groupId: 'g2', order: 0, active: true }],
      ['chat', 'prod', { groupId: 'g2', order: 1, active: false }],
    ]);
    expect(plan.tabs[0]).toMatchObject({ folder: '/srv' });
    expect(plan.tabs[1]).toMatchObject({ target: shell, cluster: false, folder: 'C:\\work' });
    expect(plan.skipped).toEqual({
      deleted: ['saved-deleted', 'old chat'],
      shells: ['Gone'],
      serial: ['name-s1'],
      programs: ['pc'],
      // t2's session has no tab in the plan, t3's session is gone, `missing` is deleted.
      tunnels: 3,
    });
    expect(plan.tunnels.map((t) => t.id)).toEqual(['t1']);
    expect(plan.focused).toBe('g2');
    expect(plan.root).toMatchObject({ type: 'split', sizes: [0.25, 0.75] });
    expect(skippedCount(plan.skipped)).toBe(8);
    expect(skippedLines(plan.skipped)).toEqual([
      '삭제된 세션 2개(saved-deleted, old chat)는 건너뜁니다.',
      '이 PC에 없는 셸 1개(Gone)는 건너뜁니다.',
      '이미 열린 시리얼 세션 1개(name-s1)는 건너뜁니다.',
      '알 수 없는 채팅 프로그램 1개(pc)는 건너뜁니다.',
      '지워졌거나 세션 탭이 없는 터널 3개는 켜지 않습니다.',
    ]);
  });

  it('removes a group left empty, renumbers focus, and folds a split with one child', () => {
    const data = workspace(
      {
        type: 'split',
        dir: 'column',
        sizes: [1, 1, 2],
        children: [
          group([saved('gone1')]),
          group([saved('p1')]),
          group([saved('gone2'), saved('p2')], 0),
        ],
      },
      { focused: 0 },
    );
    const plan = restorePlan(data, sources(), ids());
    // The first group went; focus falls back to the first group kept.
    expect(plan.root).toMatchObject({ type: 'split', sizes: [1 / 3, 2 / 3] });
    expect(groups(plan.root).map((g) => g.id)).toEqual(['g2', 'g3']);
    expect(plan.focused).toBe('g2');
    // The shown tab was left out, so the first kept tab shows.
    expect(plan.tabs.map((t) => t.slot)).toEqual([
      { groupId: 'g2', order: 0, active: true },
      { groupId: 'g3', order: 0, active: true },
    ]);
    const single = restorePlan(
      workspace(
        {
          type: 'split',
          dir: 'row',
          sizes: [1, 1],
          children: [group([saved('x')]), group([saved('p1')])],
        },
        { focused: 1 },
      ),
      sources(),
      ids(),
    );
    expect(single.root).toEqual({ type: 'group', id: 'g2', tabs: [], active: '' });
    expect(single.focused).toBe('g2');
    const nothing = restorePlan(workspace(group([saved('x')])), sources(), ids());
    expect(nothing.tabs).toEqual([]);
    expect(groups(nothing.root)).toHaveLength(1);
    expect(nothing.focused).toBe(groups(nothing.root)[0].id);
  });

  it('reads format 1 as it is, and format 2 with agents, chat histories and windows', () => {
    const v1 = restorePlan(workspace(group([saved('p1', '/srv')])), sources(), ids());
    expect(v1.tabs).toEqual([expect.objectContaining({ kind: 'saved', folder: '/srv' })]);
    expect(v1.tabs[0]).not.toHaveProperty('agent');
    expect(v1.windows).toEqual([]);
    const agent = { program: 'codex' as const, mode: 'auto' };
    const bounds = { x: 10, y: 20, width: 900, height: 600 };
    const v2 = restorePlan(
      workspace(
        group([
          { ...saved('p1'), agent },
          { kind: 'local', targetId: 'pwsh', label: 'pwsh', folder: 'C:/w', agent },
          {
            kind: 'chat',
            place: { kind: 'local' },
            label: '이 PC',
            folder: '',
            program: 'claude',
            history: 'h1',
          },
        ]),
        {
          v: 2,
          tunnels: ['t2'],
          windows: [{ tab: { ...saved('p2'), agent }, bounds }, { tab: saved('gone') }],
        },
      ),
      sources(),
      ids(),
    );
    expect(v2.tabs.map((t) => (t.kind === 'chat' ? t.history : t.agent))).toEqual([
      agent,
      agent,
      'h1',
    ]);
    expect(v2.windows).toEqual([
      { tab: expect.objectContaining({ profile: expect.objectContaining({ id: 'p2' }) }), bounds },
    ]);
    // A window's connection counts as opened, so its tunnels come along; a deleted one is skipped.
    expect(v2.tunnels.map((t) => t.id)).toEqual(['t2']);
    expect(v2.skipped.deleted).toEqual(['saved-gone']);
    expect(agentTabs(v2)).toBe(3);
    // Every tab in windows leaves the main window's one group empty.
    const windowsOnly = restorePlan(
      workspace({ type: 'group', tabs: [], active: 0 }, { v: 2, windows: [{ tab: saved('p1') }] }),
      sources(),
      ids(),
    );
    expect(windowsOnly.tabs).toEqual([]);
    expect(windowsOnly.windows).toHaveLength(1);
    expect(groups(windowsOnly.root)).toHaveLength(1);
  });

  it('says how many names it does not list', () => {
    const many = {
      deleted: ['a', 'b', 'c', 'd', 'e'],
      shells: [],
      serial: [],
      programs: [],
      tunnels: 0,
    };
    expect(skippedLines(many)).toEqual(['삭제된 세션 5개(a, b, c 외 2개)는 건너뜁니다.']);
    expect(skippedLines({ ...many, deleted: [] })).toEqual([]);
  });
});

const tab = (id: string): TabRef => ({ kind: 'session', tabId: id });
const key = (id: string) => `session:${id}`;
const layoutOf = (root: LayoutNode, focused = 'a'): Layout => ({ root, focused });
const split = (...children: LayoutNode[]): LayoutNode => ({
  type: 'split',
  dir: 'row',
  sizes: children.map(() => 1 / children.length),
  children,
});
const g = (
  id: string,
  tabs: TabRef[],
  active = tabs[0] ? `session:${(tabs[0] as { tabId: string }).tabId}` : '',
) => ({
  type: 'group' as const,
  id,
  tabs,
  active,
});

describe('laying out the restored shape', () => {
  const shape = split(g('n1', []), g('n2', []));
  it('takes the shape as it is when no tab is open', () => {
    expect(restoreShape(layoutOf(g('old', [])), shape, 'n2')).toEqual({
      root: shape,
      focused: 'n2',
    });
  });

  it('keeps every open tab, in the first group, with the focused one still shown', () => {
    const open = layoutOf(split(g('a', [tab('x'), tab('y')], key('x')), g('b', [tab('z')])), 'b');
    const next = restoreShape(open, shape, 'n2');
    expect(next.focused).toBe('n2');
    expect(groups(next.root).map((x) => [x.id, x.tabs, x.active])).toEqual([
      ['n1', [tab('x'), tab('y'), tab('z')], key('z')],
      ['n2', [], ''],
    ]);
  });
});

describe('opening a restored tab into its group', () => {
  it('adds at the end without taking focus, and shows it only in an empty group', () => {
    const start = layoutOf(split(g('a', [tab('x')]), g('b', [])), 'a');
    const first = openIn(start, tab('y'), 'b');
    expect(first.focused).toBe('a');
    expect(groups(first.root)[1]).toMatchObject({ tabs: [tab('y')], active: key('y') });
    const second = openIn(first, tab('w'), 'a');
    expect(groups(second.root)[0]).toMatchObject({ tabs: [tab('x'), tab('w')], active: key('x') });
    expect(openIn(second, tab('w'), 'b')).toBe(second);
  });

  it('falls back to the usual opening when the group is gone', () => {
    const start = layoutOf(g('a', [tab('x')]), 'a');
    const next = openIn(start, tab('y'), 'closed');
    expect(groups(next.root)[0].tabs).toEqual([tab('x'), tab('y')]);
  });
});

describe('seating restored tabs as they arrive', () => {
  const slot = (order: number, active = false): Slot => ({ groupId: 'b', order, active });

  it('puts them in saved order whatever order they open in, ahead of other tabs', () => {
    // Saved order: r0, r1, r2; r1 shows. r2 opens first, then a tab the user opened, then r0, r1.
    let layout = layoutOf(split(g('a', [tab('x')]), g('b', [])), 'a');
    const orders = new Map<string, number>();
    const arrive = (id: string, s: Slot) => {
      layout = openIn(layout, tab(id), 'b');
      orders.set(key(id), s.order);
      layout = seat(layout, key(id), s, orders);
    };
    arrive('r2', slot(2));
    layout = openIn(layout, tab('mine'), 'b');
    arrive('r0', slot(0));
    arrive('r1', slot(1, true));
    const b = groups(layout.root)[1];
    expect(b.tabs).toEqual([tab('r0'), tab('r1'), tab('r2'), tab('mine')]);
    expect(b.active).toBe(key('r1'));
    expect(layout.focused).toBe('a');
  });

  it('leaves a tab the user moved meanwhile, and changes nothing when already in place', () => {
    const moved = layoutOf(split(g('a', [tab('x'), tab('r0')]), g('b', [tab('r1')])), 'a');
    const orders = new Map([
      [key('r0'), 0],
      [key('r1'), 1],
    ]);
    expect(seat(moved, key('r0'), slot(0, true), orders)).toBe(moved);
    expect(seat(moved, key('r1'), slot(1), orders)).toBe(moved);
    expect(seat(moved, key('r1'), slot(1, true), orders)).toBe(moved);
  });
});
