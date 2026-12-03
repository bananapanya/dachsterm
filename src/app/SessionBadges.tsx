import { useSyncExternalStore } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { isFtpProtocol } from '../features/sessions/protocol';
import type { TerminalSession } from '../features/terminal/session';
import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { runningTunnels } from './runningTunnels';
import { useNarrowViewport } from './useNarrowViewport';
import { nextTab, openOf, type ChatPlace } from './serverScope';
import type { Workspace } from './useWorkspaceLayout';
import { focusActiveTerminal, focusSelectedTab } from './WorkspaceGrid';
import { allTabs, tabKey, type TabRef } from './workspaceLayout';

type Badge = { icon: IconName; count: number; label: string; go(): void };

/**
 * What is open for each saved session, shown beside its row in the connection tree only when there
 * is something (IX.8). Each mark goes there: the next tab of the session or chat on every press,
 * or the tunnel window on the terminal whose connection the tunnels run over.
 */
export function useSessionBadges({
  workspace,
  tabs: sessions,
  chats,
  closeDrawer,
  tunnels: tunnelWindow,
}: {
  workspace: Pick<Workspace, 'layout' | 'focusedGroup' | 'open'>;
  tabs: readonly TerminalSession[];
  chats: readonly ChatPlace[];
  /** In a narrow window the sidebar covers the tabs, so it closes and the tab takes focus. */
  closeDrawer(): void;
  /** Opens the tunnel window, which works on the focused terminal. */
  tunnels(): void;
}) {
  const narrow = useNarrowViewport();
  // Read by the activity list every two seconds already; nothing more is asked of the backend.
  const tunnels = useSyncExternalStore(runningTunnels.subscribe, runningTunnels.snapshot);
  const order = allTabs(workspace.layout.root).map(tabKey);
  const focused = workspace.focusedGroup.active;
  const show = (tab: TabRef | undefined) => {
    if (!tab) return;
    workspace.open(tab);
    if (!narrow) return;
    closeDrawer();
    if (tab.kind === 'session') focusActiveTerminal();
    else focusSelectedTab();
  };
  return (profile: Profile) => {
    const open = openOf(profile.id, sessions, chats, tunnels, order);
    const badges: Badge[] = [
      {
        icon: isFtpProtocol(profile.protocol) ? 'folder' : 'terminal',
        count: open.tabs.length,
        label: tr('app.sessionBadges.tabs', { count: open.tabs.length }),
        go: () => show(nextTab(open.tabs, focused)),
      },
      {
        icon: 'chat',
        count: open.chats.length,
        label: tr('app.sessionBadges.chats', { count: open.chats.length }),
        go: () => show(nextTab(open.chats, focused)),
      },
      {
        icon: 'tunnel',
        count: open.tunnels.length,
        label: tr('app.sessionBadges.tunnels', { count: open.tunnels.length }),
        go: () => {
          const terminal = sessions.find((s) => s.connectionId === open.tunnels[0]);
          // The tunnel window works on the focused terminal, so that tab comes first.
          if (terminal) show({ kind: 'session', tabId: terminal.tabId });
          tunnelWindow();
        },
      },
    ].filter((badge): badge is Badge => badge.count > 0);
    if (!badges.length) return null;
    return (
      <span className="session-open">
        {badges.map((badge) => (
          <button
            key={badge.icon}
            type="button"
            className="session-open-mark"
            aria-label={`${profile.name} ${badge.label}`}
            title={badge.label}
            onClick={badge.go}
          >
            <span aria-hidden="true">
              <Icon name={badge.icon} size={12} />
            </span>
            {badge.count}
          </button>
        ))}
      </span>
    );
  };
}
