import type { AgentCommand } from '../features/agents/agentHere';
import type { DiffBase } from '../features/git/gitDiff';
import { isWithin, type PathStyle, type WorktreeLinks } from '../features/git/gitWorktree';
import type { TerminalSession } from '../features/terminal/session';
import { localTargetOf } from '../features/terminal/sessionKind';
import type { Profile } from '../lib/ipc';
import { isMac } from '../lib/platform';
import { openHereBlocked, type FolderTerminal } from './folderActions';
import { placeOf, sessionRef, type TabPlace } from './tabOpening';
import { reviewable } from './useReviewTabs';
import type { Workspace } from './useWorkspaceLayout';

type Tab = Pick<TerminalSession, 'kind' | 'connectionId' | 'snapshot' | 'programStatus'> & {
  profile: Pick<
    Profile,
    'id' | 'name' | 'host' | 'port' | 'username' | 'tmuxSession' | 'workspace'
  >;
  localTarget?: TerminalSession['localTarget'];
};

export type GitLinkDeps = {
  tabs: readonly TerminalSession[];
  reviews: { open(session: TerminalSession, folder?: string, base?: DiffBase): void };
  agent: {
    here(
      place: TabPlace,
      session: TerminalSession | undefined,
      agent: AgentCommand,
      beside?: undefined,
      folder?: string,
    ): void;
  };
  workspace: Pick<Workspace, 'open'>;
  tools: { open(id: 'agentMonitor'): void };
  savedProfile: (tab: TerminalSession) => Profile;
};

/** The agent monitor's name for a tab's machine, or null for one it does not read. */
export function monitorMachine(tab: Pick<Tab, 'kind' | 'connectionId' | 'localTarget'>) {
  if (tab.kind === 'ssh') return `ssh:${tab.connectionId}`;
  const target = localTargetOf(tab);
  if (!target) return null;
  return target.kind === 'wsl' ? target.id : 'local';
}

/**
 * The machine a tab's folders are on, for telling which tabs share a disk: two SSH tabs of one
 * account on one server do, whichever saved session or connection opened them.
 */
export function diskOf(tab: Tab) {
  if (tab.kind === 'ssh') {
    const { username, host, port } = tab.profile;
    return `ssh:${username}@${host}:${port}`;
  }
  return monitorMachine(tab);
}

/** This PC's own folders are Windows paths, except on a Mac. */
export const pathStyleOf = (tab: Pick<Tab, 'kind' | 'localTarget'>): PathStyle =>
  localTargetOf(tab)?.kind === 'shell' && !isMac ? 'windows' : 'posix';

/** The names of the tabs on the same disk as `view` whose shell is in `path` or inside it. */
export function tabsWithin(tabs: readonly Tab[], view: Tab, path: string): string[] {
  const disk = diskOf(view);
  const style = pathStyleOf(view);
  const names = tabs.flatMap((tab) => {
    const folder = tab.snapshot().directory;
    return disk && diskOf(tab) === disk && folder && isWithin(folder, path, style)
      ? [tab.profile.name]
      : [];
  });
  return [...new Set(names)];
}

/**
 * What the sidebar's Git view reaches in the rest of the window: the change review, and for a
 * worktree row a terminal, an agent, a review or the session working in it (AW.6). The Git view
 * and those features meet only here.
 */
export function gitLinks({ tabs, reviews, agent, workspace, tools, savedProfile }: GitLinkDeps) {
  return {
    review: (session: TerminalSession | undefined) =>
      reviewable(session) && session
        ? (base?: DiffBase) => reviews.open(session, undefined, base)
        : undefined,
    worktrees(session: TerminalSession, terminal: FolderTerminal): WorktreeLinks {
      const free = !openHereBlocked(session);
      const place = () => placeOf(session, savedProfile(session));
      return {
        machine: monitorMachine(session),
        style: pathStyleOf(session),
        terminal: free ? (path) => terminal.openHere(session, path) : undefined,
        agent: free
          ? (path, program) => agent.here(place(), session, program, undefined, path)
          : undefined,
        // Only where the review tab can read: SSH, WSL and this PC's shells.
        review: reviewable(session) ? (path) => reviews.open(session, path) : undefined,
        tabsWithin: (path) => tabsWithin(tabs, session, path),
        goToSession: (running) => {
          const tab = tabs.find(
            (t) => t.programStatus.agentSession()?.sessionId === running.sessionId,
          );
          if (tab) workspace.open(sessionRef(tab));
          else tools.open('agentMonitor');
        },
      };
    },
  };
}
