import { tr } from '../lib/i18n';
import { lazy, Suspense, useState } from 'react';
import {
  monitorTools,
  networkTools,
  type NetworkToolId,
  type TabToolId,
} from '../features/tools/catalog';
import type { VaultReady } from '../lib/useSource';
import type { TerminalSession } from '../features/terminal/session';
import type { HandoffOf } from '../lib/handoff';
import type { Profile } from '../lib/ipc';
import { agentMonitorLinks } from './agentMonitorLinks';
import { sshSources } from './agentSources';
import { useServerAdminTabs } from './useServerAdminTabs';
import { PlainTab } from './GroupTabBar';
import type { Opening, TabPlace } from './tabOpening';
import type { AgentReview } from './useReviewTabs';
import { toolStart, type ServerScope } from './serverScope';
import { useSearchTab, type SearchLinks } from './useSearchTab';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';

const ToolPane = lazy(() => import('../features/tools/ToolPane'));
const AgentMonitorPane = lazy(() => import('../features/agentMonitor/AgentMonitorPane'));
type ToolRef = Extract<TabRef, { kind: 'tool' | 'server' }>;
const refOf = (id: TabToolId): ToolRef => ({ kind: 'tool', id });
/** What another feature sent a tool, and the tool whose form it fills. */
type Received = HandoffOf<'serviceCheck' | 'portOpenCheck'>;
const toolOf = { serviceCheck: 'service', portOpenCheck: 'portOpen' } as const;

/**
 * Tool tabs: the network tools, the search tab and the server management tabs. A tool opens once,
 * and closing a network tool's tab lets go of its remote source.
 */
export function useToolTabs({
  workspace,
  profiles,
  sessions,
  vaultReady,
  search: searchLinks,
}: {
  workspace: Workspace;
  profiles: Profile[];
  sessions: TerminalSession[];
  vaultReady: VaultReady;
  /** What the search tab reaches, and a new tab on a place and a session's review for the monitor. */
  search: SearchLinks & {
    openTab: (place: TabPlace, opening: Opening) => void;
    reviews?: { openAgent(review: AgentReview): void };
  };
}) {
  const server = useServerAdminTabs(workspace, sessions);
  const [open, setOpen] = useState<TabToolId[]>([]);
  const [received, setReceived] = useState<Partial<Record<NetworkToolId, Received>>>({});
  /** The session a tool started from when it opened, chosen from the focused tab's server. */
  const [starts, setStarts] = useState<Partial<Record<TabToolId, string | null>>>({});
  const search = useSearchTab({ workspace, sessions, links: searchLinks });
  /** Opens a tool. A tool opened now starts from the server of `scope`; an open one keeps its own. */
  const openTool = (id: TabToolId, scope?: ServerScope | null) => {
    if (!open.includes(id)) setStarts((old) => ({ ...old, [id]: toolStart(scope) }));
    setOpen((old) => (old.includes(id) ? old : [...old, id]));
    workspace.open(refOf(id));
  };
  /** Opens the tool with what it was sent. The tool fills its form and runs nothing. */
  const receive = (next: Received) => {
    setReceived((old) => ({ ...old, [toolOf[next.kind]]: next }));
    openTool(toolOf[next.kind]);
  };
  const close = (key: string) => {
    if (search.close(key)) return true;
    const id = open.find((tool) => tabKey(refOf(tool)) === key);
    if (!id) return server.close(key);
    // A target handed over belongs to that tab: opened again, it starts empty.
    if (id !== 'agentMonitor') setReceived((old) => ({ ...old, [id]: undefined }));
    setStarts((old) => ({ ...old, [id]: undefined }));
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
  const toolTitle = (key: string) =>
    [...networkTools, ...monitorTools].find((tool) => key === tabKey(refOf(tool.id)))?.title;
  return {
    sources: { profiles, live, vaultReady },
    order: [...open.map(refOf), ...search.order, ...server.order],
    /** Opens the server management tab of a connected SSH terminal (SM.1). */
    server: server.open,
    open: openTool,
    /** Opens the search tab on a folder, as the palette asks. */
    search: (place: HandoffOf<'fileSearch'>) => void search.receive(place),
    /** The router's targets that end in a tool tab (`useHandoffRouter`). */
    handoffTargets: {
      serviceCheck: receive,
      portOpenCheck: receive,
      fileSearch: search.receive,
      agentMonitor: () => openTool('agentMonitor'),
    },
    close,
    /** The words on a tool tab's header, for the palette. */
    title: (key: string) => search.title(key) ?? toolTitle(key) ?? server.title(key),
    /** The terminal a focused tool tab works on, so the sidebar shows its files. */
    owner: search.owner,
    renderTab: (tab: ToolRef, active: boolean, select: () => void) =>
      tab.kind === 'server' ? (
        server.renderTab(tab, active, select, () => close(tabKey(tab)))
      ) : tab.id === 'search' ? (
        search.renderTab(active, select)
      ) : (
        <PlainTab
          tabKey={tabKey(tab)}
          title={toolTitle(tabKey(tab)) ?? ''}
          active={active}
          select={select}
          close={() => close(tabKey(tab))}
        />
      ),
    renderCell: (tab: ToolRef, visible: boolean) =>
      tab.kind === 'server' ? (
        server.renderCell(tab, visible)
      ) : tab.id === 'search' ? (
        search.renderCell(visible)
      ) : tab.id === 'agentMonitor' ? (
        <Suspense fallback={visible ? <p>{tr('agentMonitor.preparing')}</p> : null}>
          <AgentMonitorPane
            sources={() => sshSources(sessions)}
            visible={visible}
            links={agentMonitorLinks({
              sessions,
              profiles,
              workspace,
              folders: searchLinks.folders,
              openTab: searchLinks.openTab,
              reviews: searchLinks.reviews,
            })}
          />
        </Suspense>
      ) : (
        <Suspense fallback={visible ? <p>{tr('app.useToolTabs.preparing')}</p> : null}>
          <ToolPane
            tool={tab.id}
            profiles={profiles}
            live={live}
            vaultReady={vaultReady}
            handoff={received[tab.id] ?? null}
            start={starts[tab.id] ?? null}
          />
        </Suspense>
      ),
  };
}
