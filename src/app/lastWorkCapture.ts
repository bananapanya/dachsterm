import type { TerminalSession } from '../features/terminal/session';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import type { TunnelStatus } from '../features/tunnels/serverPorts';
import type { AgentRun } from '../lib/agentResume';
import { restoredTab } from './restoredTabs';
import type { Layout } from './workspaceLayout';
import {
  captureWorkspace,
  folderOf,
  shortLabel,
  type ChatOf,
  type SavedNode,
  type SavedTab,
  type SavedWindow,
  type SavedWorkspace,
  type WindowBounds,
} from './workspaceSnapshot';

/** The agent a tab runs now, or the one it was restored with until its line is typed (AW.12). */
export const tabAgent = (session: TerminalSession): AgentRun | undefined =>
  session.programStatus.agentRun() ?? restoredTab(session)?.agent;

/** What a tab moving to a window of its own takes along, for that window's part of the last work. */
export type WindowStart = { folder?: string; agent?: AgentRun };

export function windowStart(session: TerminalSession): WindowStart {
  const folder = folderOf(session) ?? restoredTab(session)?.folder;
  const agent = tabAgent(session);
  return { ...(folder ? { folder } : {}), ...(agent ? { agent } : {}) };
}

/** Every tab a saved work opens: the main window's, then the windows'. */
export function savedTabs(data: SavedWorkspace): SavedTab[] {
  const walk = (node: SavedNode): SavedTab[] =>
    node.type === 'group' ? node.tabs : node.children.flatMap(walk);
  return [...walk(data.root), ...(data.windows ?? []).map((w) => w.tab)];
}

/** How many tabs a saved work opens, and in how many of them an agent continues. */
export function workCount(data: SavedWorkspace) {
  const tabs = savedTabs(data);
  return { tabs: tabs.length, agents: tabs.filter((t) => t.kind !== 'chat' && t.agent).length };
}

/** An independent window as `detached_windows` reports it. */
export type DetachedReport = WindowStart & {
  profileId: string;
  label: string;
  bounds: WindowBounds | null;
};

export type LastWorkSources = {
  layout: Layout;
  sessions: readonly TerminalSession[];
  chat: ChatOf;
  /** The open independent windows. */
  windows: readonly DetachedReport[];
  tunnels: readonly TunnelStatus[];
  configs: readonly TunnelConfig[];
};

const savedWindow = (
  profileId: string,
  label: string,
  start: WindowStart,
  bounds: WindowBounds | null | undefined,
): SavedWindow => ({
  tab: { kind: 'saved', profileId, label: shortLabel(label), ...start },
  ...(bounds ? { bounds } : {}),
});

/**
 * The last work as it is now (AW.12): the main window's tabs as a named workspace keeps them, with
 * each terminal tab's agent and each chat's history entry, the saved tunnels running on them, and
 * the independent windows. A restored tab bound for a window that has not opened yet counts as that
 * window. Null when there is no tab to keep.
 */
export function captureLastWork(sources: LastWorkSources): SavedWorkspace | null {
  const bound = (s: TerminalSession) => restoredTab(s)?.window !== undefined;
  const capture = captureWorkspace(
    sources.layout,
    {
      sessions: sources.sessions.filter((s) => !bound(s)),
      chat: sources.chat,
      agent: tabAgent,
      folder: (s) => restoredTab(s)?.folder,
    },
    { tunnels: sources.tunnels, configs: sources.configs },
  );
  const pending = sources.sessions.filter(bound).map((s) => {
    const { window } = restoredTab(s)!;
    return savedWindow(s.profile.id, s.profile.name, windowStart(s), window);
  });
  const windows = [
    ...pending,
    ...sources.windows.map((w) =>
      savedWindow(
        w.profileId,
        w.label,
        { ...(w.folder ? { folder: w.folder } : {}), ...(w.agent ? { agent: w.agent } : {}) },
        w.bounds,
      ),
    ),
  ].slice(0, Math.min(16, 64 - capture.tabs.length));
  // Tunnels that start with their tab anyway are not kept, as in a named workspace.
  const tunnels = capture.tunnels.map((t) => t.config.id);
  if (capture.data) return { ...capture.data, tunnels, ...(windows.length ? { windows } : {}) };
  if (!windows.length) return null;
  const empty = { type: 'group' as const, tabs: [], active: 0 };
  return { v: 2, root: empty, focused: 0, tunnels: [], folders: [], windows };
}
