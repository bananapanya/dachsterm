import { tr } from '../lib/i18n';
import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import type { TerminalSession } from '../features/terminal/session';
import { PlainTab } from './GroupTabBar';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';

const Pane = lazy(() => import('../features/tools/ServerAdminPane'));
type ServerRef = Extract<TabRef, { kind: 'server' }>;
type Target = { id: string; name: string; folder: string; startDisk: boolean; version: number };
const refOf = (id: string): ServerRef => ({ kind: 'server', id });
function ConnectedPane({
  session,
  target,
  visible,
}: {
  session: TerminalSession;
  target: Target;
  visible: boolean;
}) {
  const connected = useSyncExternalStore(
    session.subscribe,
    () => session.connectionId === target.id && session.snapshot().status === 'connected',
  );
  return connected ? (
    <Suspense fallback={<p>{tr('app.useServerAdminTabs.preparing')}</p>}>
      <Pane key={target.version} {...target} visible={visible} />
    </Suspense>
  ) : (
    <p>{tr('app.useServerAdminTabs.sshConnectionTerminated')}</p>
  );
}
export function useServerAdminTabs(workspace: Workspace, sessions: TerminalSession[]) {
  const [targets, setTargets] = useState<Target[]>([]);
  function open(session: TerminalSession, path?: string) {
    if (session.kind !== 'ssh' || session.snapshot().status !== 'connected') return;
    const id = session.connectionId;
    setTargets((old) => {
      const exists = old.find((t) => t.id === id);
      if (exists && !path) return old;
      const target = {
        id,
        name: session.profile.name,
        folder: path ?? session.snapshot().directory ?? '/',
        startDisk: !!path,
        version: (exists?.version ?? 0) + 1,
      };
      return exists ? old.map((t) => (t === exists ? target : t)) : [...old, target];
    });
    workspace.open(refOf(id));
  }
  const title = (key: string) => {
    const target = targets.find((t) => tabKey(refOf(t.id)) === key);
    return target && tr('app.useServerAdminTabs.serverManagement') + target.name;
  };
  return {
    open,
    /** The words on a server tab's header, for the palette. */
    title,
    order: targets.map((t) => refOf(t.id)),
    close: (key: string) => {
      const target = targets.find((t) => tabKey(refOf(t.id)) === key);
      if (!target) return false;
      setTargets((old) => old.filter((t) => t.id !== target.id));
      workspace.close(key);
      return true;
    },
    renderTab: (tab: ServerRef, active: boolean, select: () => void, close: () => void) => (
      <PlainTab
        tabKey={tabKey(tab)}
        title={title(tabKey(tab)) ?? ''}
        {...{ active, select, close }}
      />
    ),
    renderCell: (tab: ServerRef, visible: boolean) => {
      const target = targets.find((t) => t.id === tab.id);
      const session = sessions.find((s) => s.connectionId === tab.id);
      return target && session ? (
        <ConnectedPane {...{ target, session, visible }} />
      ) : (
        <p>{tr('app.useServerAdminTabs.sshConnectionTerminated')}</p>
      );
    },
  };
}
