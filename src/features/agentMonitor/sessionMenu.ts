import type { MenuItem } from '../../components/ContextMenu';
import { tr } from '../../lib/i18n';
import type { SessionView } from './types';

/** What the rest of the app offers for a session, by the machine it runs on. */
export type SessionLinks = {
  /** Brings the tab of the machine to the front, or null when no tab shows it. */
  tabOf(machine: string): (() => void) | null;
  /** Opens a new terminal in `folder` on the machine, or null when no tab can open one there. */
  terminalAt(machine: string, folder: string): (() => void) | null;
};

/** A session's right-click menu. Nothing in it acts on the session itself: the monitor only reads. */
export function sessionMenu(
  session: SessionView,
  links: SessionLinks,
  copy: (text: string) => void,
): MenuItem[] {
  const items: MenuItem[] = [];
  const tab = links.tabOf(session.machine);
  if (tab) items.push({ label: tr('agentMonitor.menuGoToTab'), run: tab });
  const { cwd } = session;
  const terminal = cwd ? links.terminalAt(session.machine, cwd) : null;
  if (terminal) items.push({ label: tr('agentMonitor.menuTerminalHere'), run: terminal });
  if (cwd)
    items.push({
      label: tr('agentMonitor.menuCopyFolder'),
      separated: items.length > 0,
      run: () => copy(cwd),
    });
  items.push({ label: tr('agentMonitor.menuCopySession'), run: () => copy(session.sessionId) });
  return items;
}
