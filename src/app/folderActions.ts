import type { MenuItem } from '../components/ContextMenu';
import type { AgentCommand } from '../features/agents/agentHere';
import { insertText, quotedPath } from '../features/terminal/pathInsert';
import type { LocalTarget, TerminalSession } from '../features/terminal/session';
import { localTargetOf } from '../features/terminal/sessionKind';
import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { showsWorkspace } from './inputPanes';
import type { Opening, TabPlace } from './tabOpening';
import type { TabRef } from './workspaceLayout';

/** The part of a tab that decides what its folders can be taken to. */
export type FolderTab = Pick<TerminalSession, 'kind' | 'localTarget'> & {
  profile: Pick<Profile, 'tmuxSession' | 'workspace'>;
};

/** A shell the user sees and types into. A Kubernetes workspace tab hides its shell. */
const hasShell = ({ kind, profile }: FolderTab) =>
  (kind === 'ssh' || kind === 'local') && profile.workspace !== 'kubernetes';

/** Why a new terminal cannot start in a folder of this tab's files, or null when it can. */
export function openHereBlocked(tab: FolderTab): string | null {
  if (!hasShell(tab)) return tr('app.folderActions.cannotOpenTerminalHere');
  // An existing tmux session is only attached to, so where it is cannot be chosen.
  if (tab.kind === 'ssh' && tab.profile.tmuxSession) return tr('app.folderActions.tmuxStartFolder');
  return null;
}

/** Why a path cannot be typed into this tab, or null when it can. */
export const insertBlocked = (tab: FolderTab) =>
  hasShell(tab) ? null : tr('app.folderActions.noTerminalForPath');

/** The ways from a folder of a tab's files, or of this PC's with no tab open, to a terminal. */
export type FolderTerminal = {
  /** A new tab on the same connection or shell that starts in the folder. */
  openHere(session: TerminalSession, folder: string): void;
  /** Types the path, quoted for the tab's shell, into the tab's terminal. Enter is never sent. */
  insertPath(session: TerminalSession, path: string): void;
  /** This PC's first shell. The sidebar shows its files while no tab is open. */
  pc?: LocalTarget;
  /** A new tab of `pc` that starts in the folder, for those files. */
  openOnPc(folder: string): void;
};

export function folderTerminal(
  openLike: (session: TerminalSession, opening: Opening) => void,
  openTab: (place: TabPlace, opening: Opening) => void,
  /** Brings a tab to the front, since the files on screen may belong to a tab behind. */
  show: (tab: TabRef) => void,
  locals: readonly LocalTarget[],
): FolderTerminal {
  const pc = locals.find((target) => target.kind === 'shell');
  return {
    pc,
    openOnPc: (folder) => pc && openTab({ kind: 'local', target: pc }, { folder }),
    openHere: (session, folder) => openLike(session, { folder }),
    insertPath(session, path) {
      const text = quotedPath(session, path);
      show({ kind: 'session', tabId: session.tabId });
      // A tab showing the Kubernetes workspace has its shell hidden, and nothing is typed unseen.
      if (showsWorkspace(session) || !insertText(session, text))
        return session.notice(tr('app.folderActions.pathNotTyped', { path: text }));
      // A tab that was behind can take the keyboard only once it is drawn.
      requestAnimationFrame(() => session.terminal.focus());
    },
  };
}

export type FolderMenuActions = {
  openHere(path: string): void;
  /** Absent with no terminal to type into: this PC's files while no tab is open. */
  insertPath?(path: string): void;
  /** Absent unless the editor the user chose is one that opens folders. */
  openInEditor?(path: string): void;
  /** Starts Claude Code or Codex in a new tab in the folder, after the agent's own dialog. */
  agentHere?(path: string, agent: AgentCommand): void;
  /** Absent where a chat has no tab to take its connection from. */
  openChat?(path: string): void;
  startAgent(path: string): void;
  /** Asks how to keep the folder among the connection tree's favorites (AC.14). */
  favorite?(path: string): void;
  /** Absent where files cannot be searched: FTP, and a window without the search tab. */
  search?(path: string): void;
  /**
   * Absent with no named workspace open now (IX.9). `has` says the folder is one of its named
   * folders already, which the menu then offers to drop instead.
   */
  workspaceFolder?: {
    has(path: string): boolean;
    add(path: string): void;
    remove(path: string): void;
  };
};

/**
 * What the app adds to a folder's menu, by the tab the files belong to. An editor only gets a
 * folder of this PC: inside WSL or on a server it would need the files brought over first. A chat
 * runs on this PC for a local shell, and inside WSL it would need the agent installed there.
 */
export function folderMenu(tab: FolderTab, path: string, actions: FolderMenuActions): MenuItem[] {
  const remote = tab.kind === 'ssh';
  const local = localTargetOf(tab)?.kind === 'shell';
  const { openInEditor, insertPath, agentHere, openChat } = actions;
  const items: MenuItem[] = [];
  if (!openHereBlocked(tab)) {
    items.push({
      label: tr('app.folderActions.openTerminalHere'),
      run: () => actions.openHere(path),
    });
    if (agentHere)
      items.push(
        { label: tr('app.folderActions.claudeHere'), run: () => agentHere(path, 'claude') },
        { label: tr('app.folderActions.codexHere'), run: () => agentHere(path, 'codex') },
      );
  }
  if (insertPath && !insertBlocked(tab))
    items.push({ label: tr('app.folderActions.insertPath'), run: () => insertPath(path) });
  if (local && openInEditor)
    items.push({ label: tr('app.folderActions.openInEditor'), run: () => openInEditor(path) });
  const { search } = actions;
  if (search && (remote || tab.kind === 'local'))
    items.push({ label: tr('app.folderActions.searchHere'), run: () => search(path) });
  if (items.length) items[0].separated = true;
  if (openChat && (remote || local))
    items.push({
      label: tr('app.sidebarFiles.openChatHere'),
      separated: true,
      run: () => openChat(path),
    });
  if (remote) items.push({ label: tr('tree.agent'), run: () => actions.startAgent(path) });
  const { favorite } = actions;
  if (favorite && (remote || localTargetOf(tab)))
    items.push({
      label: tr('app.folderActions.addFavorite'),
      separated: true,
      run: () => favorite(path),
    });
  // A named folder's place is a saved session or a shell of this PC, as the recent folders use.
  const named = actions.workspaceFolder;
  if (named && (remote || localTargetOf(tab)))
    items.push(
      named.has(path)
        ? {
            label: tr('app.folderActions.removeWorkspaceFolder'),
            separated: true,
            run: () => named.remove(path),
          }
        : {
            label: tr('app.folderActions.addWorkspaceFolder'),
            separated: true,
            run: () => named.add(path),
          },
    );
  return items;
}
