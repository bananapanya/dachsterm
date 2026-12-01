import { describe, expect, it } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import type { TunnelStatus } from '../features/tunnels/serverPorts';
import type { Profile } from '../lib/ipc';
import { nextTab, openOf, serverScope, toolStart } from './serverScope';
import type { TabRef } from './workspaceLayout';

const profile = (id: string, host = `${id}.example`) =>
  ({ id, name: id, host, port: 22, username: 'u', jumpIds: [] }) as unknown as Profile;
const web = profile('web');
const db = profile('db');

type Fake = Pick<TerminalSession, 'kind' | 'profile' | 'snapshot' | 'tabId' | 'connectionId'>;
const tab = (
  tabId: string,
  kind: TerminalSession['kind'],
  of: Profile,
  status = 'connected',
  connectionId = `c-${tabId}`,
): Fake => ({
  tabId: tabId as TerminalSession['tabId'],
  kind,
  profile: of,
  connectionId,
  snapshot: () => ({ status, message: '' }) as ReturnType<TerminalSession['snapshot']>,
});

describe('server scope', () => {
  const sessions = [tab('t1', 'ssh', web), tab('t2', 'ssh', db, 'closed')];

  it('takes the server of the terminal the sidebar follows', () => {
    const scope = serverScope(sessions[1], null, sessions, [web, db]);
    expect(scope).toMatchObject({ profile: db, terminal: sessions[1], followed: true });
  });

  it('has none for a local shell, a pod shell, FTP, Telnet or serial tab', () => {
    for (const kind of ['local', 'pod', 'ftp', 'telnet', 'serial'] as const)
      expect(serverScope(tab('x', kind, web), null, sessions, [web])).toBeNull();
  });

  it('has none for a session that was deleted, or for no tab at all', () => {
    expect(serverScope(sessions[0], null, sessions, [db])).toBeNull();
    expect(serverScope(undefined, undefined, sessions, [web])).toBeNull();
    expect(serverScope(undefined, 'gone', sessions, [web])).toBeNull();
  });

  it('gives a chat the connected terminal of its server, else any tab of it, else none', () => {
    const second = tab('t3', 'ssh', web);
    const asChat = (all: Fake[]) => serverScope(undefined, 'web', all, [web]);
    expect(asChat([tab('t0', 'ssh', web, 'closed'), second])?.terminal).toBe(second);
    const dropped = tab('t4', 'ssh', web, 'closed');
    expect(asChat([dropped])).toMatchObject({ terminal: dropped, followed: false });
    expect(asChat([])).toEqual({ profile: web, terminal: undefined, followed: false });
  });

  it('leaves out a connected tab still on the server the session pointed at before', () => {
    const old = tab('t5', 'ssh', profile('web', 'old.example'));
    const fresh = tab('t6', 'ssh', web, 'closed');
    expect(serverScope(undefined, 'web', [old, fresh], [web])?.terminal).toBe(fresh);
  });

  it('starts a tool from the server only while its terminal is connected', () => {
    expect(toolStart(serverScope(sessions[0], null, sessions, [web, db]))).toBe('web');
    expect(toolStart(serverScope(sessions[1], null, sessions, [web, db]))).toBeNull();
    expect(toolStart(serverScope(undefined, 'web', [], [web]))).toBeNull();
    expect(toolStart(null)).toBeNull();
    // A tab still on the server the session named before would need a new login.
    const old = tab('t7', 'ssh', profile('web', 'old.example'));
    expect(toolStart(serverScope(old, null, [old], [web]))).toBeNull();
  });
});

describe('what is open for a session', () => {
  const sessions = [
    tab('t1', 'ssh', web),
    tab('t2', 'ssh', db),
    tab('t3', 'ssh', web, 'closed'),
    tab('t4', 'ssh', web),
  ];
  const tunnel = (id: string, connectionId: string, status = 'running') =>
    ({ id: `${connectionId}:${id}`, connectionId, status }) as TunnelStatus;
  const chats = [
    { tab: { kind: 'chat', id: 'a' } as TabRef, profileId: 'web' },
    { tab: { kind: 'chat', id: 'b' } as TabRef, profileId: null },
    { tab: { kind: 'chat', id: 'c' } as TabRef, profileId: 'db' },
  ];
  // t4 sits before t1 in the layout; t3 was closed from the layout.
  const order = ['session:t4', 'chat:a', 'session:t1', 'session:t2', 'chat:b', 'chat:c'];

  it('counts tabs and chats of the session in layout order, whatever their state', () => {
    const open = openOf('web', sessions, chats, [], order);
    expect(open.tabs).toEqual([
      { kind: 'session', tabId: 't4' },
      { kind: 'session', tabId: 't1' },
    ]);
    expect(open.chats).toEqual([{ kind: 'chat', id: 'a' }]);
  });

  it('counts saved and temporary tunnels over its tabs, not port forwardings or others', () => {
    const tunnels = [
      tunnel('saved-1', 'c-t1'),
      tunnel('temp-1', 'c-t4', 'starting'),
      tunnel('kube-pf-1', 'c-t1'),
      tunnel('saved-2', 'c-t1', 'stopped'),
      tunnel('saved-3', 'c-t1', 'error'),
      tunnel('saved-4', 'c-t2'),
    ];
    expect(openOf('web', sessions, chats, tunnels, order).tunnels).toEqual(['c-t1', 'c-t4']);
    expect(openOf('none', sessions, chats, tunnels, order)).toEqual({
      tabs: [],
      chats: [],
      tunnels: [],
    });
  });

  it('goes round the tabs from the focused one', () => {
    const refs: TabRef[] = [
      { kind: 'session', tabId: 'a' },
      { kind: 'session', tabId: 'b' },
    ];
    expect(nextTab(refs, 'game:snake')).toEqual(refs[0]);
    expect(nextTab(refs, 'session:a')).toEqual(refs[1]);
    expect(nextTab(refs, 'session:b')).toEqual(refs[0]);
    expect(nextTab([], 'session:a')).toBeUndefined();
  });
});
