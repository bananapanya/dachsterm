import { tr } from '../lib/i18n';
import { lazy, Suspense, useState } from 'react';
import { networkTools, type ServiceHandoff, type ToolId } from '../features/tools/catalog';
import type { VaultReady } from '../features/tools/useSource';
import type { TerminalSession } from '../features/terminal/session';
import type { Profile } from '../lib/ipc';
import { useServerAdminTabs } from './useServerAdminTabs';
import { PlainTab } from './GroupTabBar';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';

const ToolPane = lazy(() => import('../features/tools/ToolPane'));
type ToolRef = Extract<TabRef, { kind: 'tool' | 'server' }>;
const refOf = (id: ToolId): ToolRef => ({ kind: 'tool', id });

/** Network tool tabs. A tool opens once, and closing its tab lets go of its remote source. */
export function useToolTabs({
  workspace,
  profiles,
  sessions,
  vaultReady,
}: {
  workspace: Workspace;
  profiles: Profile[];
  sessions: TerminalSession[];
  vaultReady: VaultReady;
}) {
  const server = useServerAdminTabs(workspace, sessions);
  const [open, setOpen] = useState<ToolId[]>([]);
  const [handoff, setHandoff] = useState<ServiceHandoff | null>(null);
  const openTool = (id: ToolId) => {
    setOpen((old) => (old.includes(id) ? old : [...old, id]));
    workspace.open(refOf(id));
  };
  const viewService = (next: ServiceHandoff) => {
    setHandoff(next);
    openTool('service');
  };
  const close = (key: string) => {
    const id = open.find((tool) => tabKey(refOf(tool)) === key);
    if (!id) return server.close(key);
    // A target handed over belongs to that tab: opened again, it starts empty.
    if (id === 'service') setHandoff(null);
    setOpen((old) => old.filter((tool) => tool !== id));
    workspace.close(key);
    return true;
  };
  // Read when the list is drawn, so it shows the terminals as they are right then.
  const live = (profileId: string) =>
    sessions.some(
      (session) =>
        session.profile.id === profileId &&
        session.kind === 'ssh' &&
        session.snapshot().status === 'connected',
    );
  return {
    order: [...open.map(refOf), ...server.order],
    server: server.open,
    open: openTool,
    close,
    renderTab: (tab: ToolRef, active: boolean, select: () => void) =>
      tab.kind === 'server' ? (
        server.renderTab(tab, active, select, () => close(tabKey(tab)))
      ) : (
        <PlainTab
          tabKey={tabKey(tab)}
          title={networkTools.find((tool) => tool.id === tab.id)?.title ?? ''}
          active={active}
          select={select}
          close={() => close(tabKey(tab))}
        />
      ),
    renderCell: (tab: ToolRef, visible: boolean) =>
      tab.kind === 'server' ? (
        server.renderCell(tab, visible)
      ) : (
        <Suspense fallback={visible ? <p>{tr('app.useToolTabs.preparing')}</p> : null}>
          <ToolPane
            tool={tab.id}
            profiles={profiles}
            live={live}
            vaultReady={vaultReady}
            handoff={tab.id === 'service' ? handoff : null}
            viewService={viewService}
          />
        </Suspense>
      ),
  };
}
