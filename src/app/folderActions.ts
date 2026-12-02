import type { MenuItem } from '../components/ContextMenu';
import { insertText, quotedPath } from '../features/terminal/pathInsert';
import type { TerminalSession } from '../features/terminal/session';
import { localTargetOf } from '../features/terminal/sessionKind';
import type { Profile } from '../lib/ipc';
import { showsWorkspace } from './inputPanes';
import type { Opening } from './tabOpening';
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
  if (!hasShell(tab)) return '이 탭의 폴더에서는 터미널을 열 수 없습니다.';
  // An existing tmux session is only attached to, so where it is cannot be chosen.
  if (tab.kind === 'ssh' && tab.profile.tmuxSession)
    return 'tmux 세션을 쓰는 연결은 시작 폴더를 정할 수 없습니다.';
  return null;
}

/** Why a path cannot be typed into this tab, or null when it can. */
export const insertBlocked = (tab: FolderTab) =>
  hasShell(tab) ? null : '이 탭에는 경로를 넣을 터미널이 없습니다.';

/** The two ways from a folder of a tab's files to a terminal. */
export type FolderTerminal = {
  /** A new tab on the same connection or shell that starts in the folder. */
  openHere(session: TerminalSession, folder: string): void;
  /** Types the path, quoted for the tab's shell, into the tab's terminal. Enter is never sent. */
  insertPath(session: TerminalSession, path: string): void;
};

export const folderTerminal = (
  openLike: (session: TerminalSession, opening: Opening) => void,
  /** Brings a tab to the front, since the files on screen may belong to a tab behind. */
  show: (tab: TabRef) => void,
): FolderTerminal => ({
  openHere: (session, folder) => openLike(session, { folder }),
  insertPath(session, path) {
    const text = quotedPath(session, path);
    show({ kind: 'session', tabId: session.tabId });
    // A tab showing the Kubernetes workspace has its shell hidden, and nothing is typed unseen.
    if (showsWorkspace(session) || !insertText(session, text))
      return session.notice(`입력하지 않았습니다. 경로: ${text}`);
    // A tab that was behind can take the keyboard only once it is drawn.
    requestAnimationFrame(() => session.terminal.focus());
  },
});

export type FolderMenuActions = {
  openHere(path: string): void;
  insertPath(path: string): void;
  /** Absent unless the editor the user chose is one that opens folders. */
  openInEditor?(path: string): void;
  openChat(path: string): void;
  startAgent(path: string): void;
  /** Absent where files cannot be searched: FTP, and a window without the search tab. */
  search?(path: string): void;
};

/**
 * What the app adds to a folder's menu, by the tab the files belong to. An editor only gets a
 * folder of this PC: inside WSL or on a server it would need the files brought over first. A chat
 * runs on this PC for a local shell, and inside WSL it would need the agent installed there.
 */
export function folderMenu(tab: FolderTab, path: string, actions: FolderMenuActions): MenuItem[] {
  const remote = tab.kind === 'ssh';
  const local = localTargetOf(tab)?.kind === 'shell';
  const { openInEditor } = actions;
  const items: MenuItem[] = [];
  if (!openHereBlocked(tab))
    items.push({ label: '여기서 터미널 열기', run: () => actions.openHere(path) });
  if (!insertBlocked(tab))
    items.push({ label: '터미널에 경로 넣기', run: () => actions.insertPath(path) });
  if (local && openInEditor)
    items.push({ label: '외부 편집기로 폴더 열기', run: () => openInEditor(path) });
  const { search } = actions;
  if (search && (remote || tab.kind === 'local'))
    items.push({ label: '이 폴더에서 찾기…', run: () => search(path) });
  if (items.length) items[0].separated = true;
  if (remote || local)
    items.push({ label: '여기서 채팅 열기', separated: true, run: () => actions.openChat(path) });
  if (remote) items.push({ label: '에이전트 시작…', run: () => actions.startAgent(path) });
  return items;
}
