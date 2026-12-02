import type { TerminalSession } from '../features/terminal/session';
import { requestSettings } from '../lib/settingsRequest';
import type { SidebarView } from './SidebarTabs';
import type { HandoffTargets } from './useHandoffRouter';
import type { Workspace } from './useWorkspaceLayout';
import { focusWindow } from './windowFocus';
import { focusActiveTerminal } from './WorkspaceGrid';
import { allTabs, tabKey, type TabRef } from './workspaceLayout';

type Places = Pick<
  HandoffTargets,
  'showTab' | 'showTransfers' | 'focusWindow' | 'tunnels' | 'update'
>;

/** The places of the main window a handoff can go back to, such as an activity entry's tab. */
export function handoffPlaces({
  workspace,
  sessions,
  showSidebar,
  tunnels,
}: {
  workspace: Pick<Workspace, 'layout' | 'open'>;
  sessions: readonly TerminalSession[];
  showSidebar(view: SidebarView): void;
  tunnels(): void;
}): Places {
  const show = (tab: TabRef) => {
    const key = tabKey(tab);
    if (!allTabs(workspace.layout.root).some((t) => tabKey(t) === key)) return false;
    workspace.open(tab);
    if (tab.kind === 'session') focusActiveTerminal();
    return true;
  };
  return {
    showTab: show,
    showTransfers: (profileId) => {
      const mine = sessions.filter((s) => s.profile.id === profileId);
      // A tab still connected shows the queue with its controls; a dropped one only lists it.
      const tab = mine.find((s) => s.snapshot().status === 'connected') ?? mine[0];
      if (!tab || !show({ kind: 'session', tabId: tab.tabId })) return false;
      showSidebar('files');
      return true;
    },
    focusWindow,
    tunnels,
    update: () => requestSettings({ section: 'update' }),
  };
}
