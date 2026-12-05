import { describe, expect, it, vi } from 'vitest';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import { blankProfile, type Profile } from '../lib/ipc';
import type { PlannedTab, RestorePlan } from './workspaceRestore';
import { afterConnect, RestoreWaits, type PlannedChat } from './workspaceWaits';

const profile = (id: string, more: Partial<Profile> = {}): Profile => ({
  ...blankProfile(),
  id,
  name: id,
  ...more,
});
const slot = (order: number) => ({ groupId: 'g', order, active: false });
const terminal = (p: Profile, order: number): PlannedTab => ({
  kind: 'saved',
  label: p.name,
  profile: p,
  slot: slot(order),
});
const chat = (p: Profile | null, order: number): PlannedChat => ({
  kind: 'chat',
  label: p?.name ?? 'pc',
  profile: p,
  folder: '/srv',
  program: 'claude',
  slot: slot(order),
});
const config = (id: string, profileId: string): TunnelConfig => ({
  id,
  profileId,
  name: id,
  kind: 'local',
  port: 8080,
  host: 'db',
  targetPort: 5432,
  autoStart: false,
});
const web = profile('web');
const db = profile('db');
const tel = profile('tel', { protocol: 'telnet' });
const plan = (tabs: PlannedTab[], tunnels: TunnelConfig[] = []): RestorePlan => ({
  root: { type: 'group', id: 'g', tabs: [], active: '' },
  focused: 'g',
  tabs,
  windows: [],
  tunnels,
  skipped: { deleted: [], shells: [], serial: [], programs: [], tunnels: 0 },
});

describe('what waits for a connection', () => {
  const tabs = [terminal(web, 0), terminal(tel, 1), chat(web, 2), chat(db, 3), chat(null, 4)];
  const tunnels = [config('t1', 'web'), config('t2', 'web')];

  it('holds chats of a session with a terminal tab in the plan, and the chosen tunnels', () => {
    const { now, waits } = afterConnect(plan(tabs, tunnels), { chats: true, tunnels: ['t2'] });
    // db has no terminal tab in the plan, and this PC's chat needs none.
    expect(now.map((c) => c.label)).toEqual(['db', 'pc']);
    expect([...waits.keys()]).toEqual(['web']);
    expect(waits.get('web')!.chats.map((c) => c.slot.order)).toEqual([2]);
    expect(waits.get('web')!.tunnels.map((t) => t.id)).toEqual(['t2']);
  });

  it('starts no chat when chats were not chosen', () => {
    const { now, waits } = afterConnect(plan(tabs, tunnels), { chats: false, tunnels: [] });
    expect(now).toEqual([]);
    expect(waits.size).toBe(0);
  });
});

type Fake = {
  profile: Profile;
  disposed: boolean;
  status: string;
  listeners: Set<() => void>;
  snapshot: () => { status: string };
  subscribe: (l: () => void) => () => void;
  set: (status: string) => void;
};
const fakeSession = (p: Profile, status = 'connecting'): Fake => {
  const s: Fake = {
    profile: p,
    disposed: false,
    status,
    listeners: new Set(),
    snapshot: () => ({ status: s.status }),
    subscribe: (l) => {
      s.listeners.add(l);
      return () => void s.listeners.delete(l);
    },
    set: (next) => {
      s.status = next;
      s.listeners.forEach((l) => l());
    },
  };
  return s;
};

describe('letting waiting chats and tunnels go', () => {
  const setup = () => {
    const { waits } = afterConnect(
      plan([terminal(web, 0), terminal(web, 1), chat(web, 2)], [config('t1', 'web')]),
      { chats: true, tunnels: ['t1'] },
    );
    const act = { tunnel: vi.fn(), chat: vi.fn() };
    return { waits: new RestoreWaits<Fake>(waits, act), act };
  };

  it('starts them on the first restored tab of the session to connect, once', () => {
    const { waits, act } = setup();
    const first = fakeSession(web);
    const second = fakeSession(web);
    waits.watch(first);
    waits.watch(second);
    expect(act.tunnel).not.toHaveBeenCalled();
    second.set('connected');
    expect(act.tunnel.mock.calls).toEqual([[config('t1', 'web'), second]]);
    expect(act.chat.mock.calls.map(([c, s]) => [c.slot.order, s])).toEqual([[2, second]]);
    first.set('connected');
    expect(act.tunnel).toHaveBeenCalledOnce();
    expect(act.chat).toHaveBeenCalledOnce();
    expect(first.listeners.size + second.listeners.size).toBe(0);
  });

  it('opens the chats on their own connection when the tab fails; tunnels wait for a reconnect', () => {
    const { waits, act } = setup();
    const tab = fakeSession(web);
    waits.watch(tab);
    tab.set('error');
    expect(act.chat.mock.calls.map(([, s]) => s)).toEqual([undefined]);
    expect(act.tunnel).not.toHaveBeenCalled();
    tab.set('connecting');
    tab.set('connected');
    expect(act.tunnel).toHaveBeenCalledOnce();
    expect(act.chat).toHaveBeenCalledOnce();
  });

  it('acts at once for a tab already connected, and nothing after stop', () => {
    const { waits, act } = setup();
    waits.watch(fakeSession(web, 'connected'));
    expect(act.tunnel).toHaveBeenCalledOnce();
    const again = setup();
    const tab = fakeSession(web);
    again.waits.watch(tab);
    again.waits.stop();
    tab.set('connected');
    again.waits.watch(fakeSession(web, 'connected'));
    expect(again.act.tunnel).not.toHaveBeenCalled();
    expect(again.act.chat).not.toHaveBeenCalled();
    expect(tab.listeners.size).toBe(0);
    // A session with nothing waiting is not watched.
    const other = fakeSession(db);
    again.waits.watch(other);
    expect(other.listeners.size).toBe(0);
  });
});
