import type { TerminalSession } from '../features/terminal/session';
import type { TunnelStatus } from '../features/tunnels/serverPorts';
import type { Profile } from '../lib/ipc';
import { onSavedServer, tunnelTerminal } from './tunnelTerminal';
import { tabKey, type TabRef } from './workspaceLayout';

type Tab = Pick<TerminalSession, 'kind' | 'profile' | 'snapshot'>;

/**
 * The saved SSH session the focused tab is about, and the terminal tab its server actions use.
 * `followed` is true when that terminal is the one the sidebar already shows.
 */
export type ServerScope<T extends Tab = TerminalSession> = {
  profile: Profile;
  terminal?: T;
  followed: boolean;
};

/**
 * What the focused tab's server is. `owner` is the terminal the sidebar follows (a terminal tab, or
 * the terminal a file, search or review tab came from); `chat` is the session of a focused chat.
 * A local shell, a pod shell, FTP, Telnet and serial tabs have no server actions to gather, and a
 * deleted session has none either.
 */
export function serverScope<T extends Tab>(
  owner: T | undefined,
  chat: string | null | undefined,
  sessions: readonly T[],
  profiles: readonly Profile[],
): ServerScope<T> | null {
  if (owner) {
    if (owner.kind !== 'ssh') return null;
    const profile = profiles.find((p) => p.id === owner.profile.id);
    return profile ? { profile, terminal: owner, followed: true } : null;
  }
  const profile = chat ? profiles.find((p) => p.id === chat) : undefined;
  if (!profile) return null;
  const terminal =
    tunnelTerminal(sessions, profile) ??
    sessions.find((s) => onSavedServer(s, profile)) ??
    sessions.find((s) => s.kind === 'ssh' && s.profile.id === profile.id);
  return { profile, terminal, followed: false };
}

/**
 * The saved session a network tool opened now starts from: only while a terminal there is connected
 * to the server the session names, whose connection the tool then shares without logging in.
 */
export function toolStart(scope: ServerScope<Tab> | null | undefined) {
  const terminal = scope?.terminal;
  if (!scope || !terminal || !onSavedServer(terminal, scope.profile)) return null;
  return terminal.snapshot().status === 'connected' ? scope.profile.id : null;
}

/** What is open for one saved session in this window, in the order the tabs are laid out. */
export type OpenThings = {
  tabs: TabRef[];
  chats: TabRef[];
  /** The connection of each running tunnel. */
  tunnels: string[];
};

export type ChatPlace = { tab: TabRef; profileId: string | null };

/**
 * Counts what is open for a saved session: its tabs, its chats and the tunnels over its tabs'
 * connections. A Kubernetes port forwarding has its own count on the Kubernetes screen and is not
 * in the tunnel window, so it is left out. `order` is every tab key in layout order.
 */
export function openOf(
  profileId: string,
  sessions: readonly Pick<TerminalSession, 'tabId' | 'connectionId' | 'profile'>[],
  chats: readonly ChatPlace[],
  tunnels: readonly TunnelStatus[],
  order: readonly string[],
): OpenThings {
  const mine = sessions.filter((s) => s.profile.id === profileId);
  const laidOut = (refs: TabRef[]) =>
    refs
      .filter((ref) => order.includes(tabKey(ref)))
      .sort((a, b) => order.indexOf(tabKey(a)) - order.indexOf(tabKey(b)));
  const connections = new Set(mine.map((s) => s.connectionId));
  return {
    tabs: laidOut(mine.map((s) => ({ kind: 'session', tabId: s.tabId }))),
    chats: laidOut(chats.filter((c) => c.profileId === profileId).map((c) => c.tab)),
    tunnels: tunnels
      .filter(
        (t) =>
          (t.status === 'running' || t.status === 'starting') &&
          !t.id.includes(':kube-pf-') &&
          connections.has(t.connectionId),
      )
      .map((t) => t.connectionId),
  };
}

/** The tab after the focused one, going round; the first when none of them is focused. */
export function nextTab(refs: readonly TabRef[], focused: string | null | undefined) {
  const at = refs.findIndex((ref) => tabKey(ref) === focused);
  return refs[(at + 1) % refs.length];
}
