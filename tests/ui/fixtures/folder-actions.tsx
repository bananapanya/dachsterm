// Isolated UI fixture. This is not part of the production entry point.
import { createRoot } from 'react-dom/client';
import { folderTerminal } from '../../../src/app/folderActions';
import type { Opening } from '../../../src/app/tabOpening';
import type { FileEntry } from '../../../src/features/files/fileList';
import type { Transfer } from '../../../src/features/files/TransferQueue';
import type { LocalTarget, TerminalSession } from '../../../src/features/terminal/session';
import type { ExternalEdit, InstalledEditor } from '../../../src/lib/externalEdit';
import { HandoffContext, type Handoff } from '../../../src/lib/handoff';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __folderTransfer?: Transfer;
    __folderEdits?: ExternalEdit[];
    __dropFiles(paths: string[], position: { x: number; y: number }): void;
    __followRemoteDirectory(path: string): void;
    __folderActions: {
      changes: Record<string, unknown>[];
      /** New tabs asked for: the tab they copy and how they open. */
      opened: [string, Opening][];
      /** Text pasted into the tab's terminal. */
      pasted: string[];
      shown: string[];
      notices: string[];
      copied: string[];
      chats: string[];
      favorites: string[];
      agents: string[];
      /** Arguments of `local_files_edit`. */
      edited: Record<string, unknown>[];
      /** What the tab remembers as the folder of its file view. */
      location: string | null;
      /** What the folder menus handed on, with `?search` making the search tab a receiver. */
      handoffs: Handoff[];
    };
  }
}
const record = (window.__folderActions = {
  changes: [],
  opened: [],
  pasted: [],
  shown: [],
  notices: [],
  copied: [],
  chats: [],
  favorites: [],
  agents: [],
  edited: [],
  location: null,
  handoffs: [],
} as Window['__folderActions']);
Object.defineProperty(navigator, 'clipboard', {
  value: { writeText: async (text: string) => void record.copied.push(text) },
});

const params = new URLSearchParams(location.search);
/**
 * `local`, `wsl`, `ssh`, `tmux` or `ftp`; `pwsh` and `cmd` are local shells of a Windows PC.
 * `none` is no tab at all, where the sidebar shows this PC's files through its first shell.
 */
const tab = params.get('tab') ?? 'local';
const windows = tab === 'pwsh' || tab === 'cmd';
if (params.has('transfer')) {
  window.__folderTransfer = {
    id: 'orders',
    profileId: 'p1',
    connectionId: 'connection-1',
    name: 'C:\\reports\\긴 주문 보고서.csv',
    direction: 'download',
    done: 1024,
    total: 2048,
    files: 1,
    status: 'paused',
    message: '',
  };
}

const entry = (name: string, directory: boolean): FileEntry => ({
  name,
  directory,
  symlink: false,
  size: directory ? null : 12,
  modified: null,
  permissions: null,
});
const home = windows ? 'C:\\Users\\u' : '/home/u';
const tree: Record<string, FileEntry[]> = windows
  ? { [home]: [entry('my dir', true)], [`${home}\\my dir`]: [] }
  : {
      '/home/u': [entry('project', true), entry('my dir', true), entry('notes.txt', false)],
      '/home/u/project': [],
      '/home/u/my dir': [],
      '/': [entry('home', true)],
      '/Volumes/USB': [entry('photos', true)],
    };
function listing(asked: string) {
  // The backend reports the folder in the system's own form; the panel joins names with `/`.
  const path = asked === '.' ? home : windows ? asked.replace(/\//g, '\\') : asked;
  const entries = tree[path];
  if (!entries) throw '폴더를 열 수 없습니다.';
  return { path, entries };
}

const editors: InstalledEditor[] = [
  { id: 'code', name: 'Visual Studio Code', path: '/Applications/code', folders: true },
  { id: 'textedit', name: '텍스트 편집기', path: '/System/TextEdit', folders: false },
];

Object.defineProperty(window, 'isTauri', { value: true });
const callbacks = new Map<number, (event: unknown) => void>();
const events = new Map<number, string>();
let callbackId = 0;
window.__dropFiles = (paths, position) => {
  for (const [id, event] of events) {
    if (event === 'tauri://drag-drop')
      callbacks.get(id)?.({ event, id, payload: { paths, position } });
  }
};
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  value: {
    unregisterListener: (_: string, id: number) => {
      events.delete(id);
      callbacks.delete(id);
    },
  },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    // The panels listen for OS file drops on their window.
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
    transformCallback: (callback: (event: unknown) => void) => {
      callbacks.set(++callbackId, callback);
      return callbackId;
    },
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === 'plugin:event|listen') {
        events.set(Number(args.handler), String(args.event));
        return args.handler;
      }
      if (command.startsWith('plugin:event|')) return 0;
      if (command === 'transfer_batch') return void record.changes.push(args);
      if (command === 'local_files_home') return home;
      if (command === 'local_files_roots')
        return windows ? ['C:\\', 'D:\\'] : ['/', '/Volumes/USB'];
      if (command === 'local_files_list' || command === 'sftp_list')
        return listing(String(args.path));
      if (command === 'sftp_change') return void record.changes.push(args);
      if (command === 'transfer_list')
        return window.__folderTransfer ? [{ ...window.__folderTransfer }] : [];
      if (command === 'edit_list') return window.__folderEdits ?? [];
      if (command === 'file_clipboard') return null;
      // `?editors=none` is a PC without an editor that opens folders.
      if (command === 'editor_list')
        return params.get('editors') === 'none' ? editors.slice(1) : editors;
      if (command === 'local_files_edit') return void record.edited.push(args);
      // Git status and anything else: the folder is simply not a repository here.
      throw `unexpected ${command}`;
    },
  },
});

const targets: Record<string, LocalTarget> = {
  local: { id: 'default-shell', name: 'zsh', kind: 'shell', follow: 'none' },
  wsl: { id: 'wsl:Ubuntu', name: 'Ubuntu', kind: 'wsl', follow: 'none' },
  pwsh: { id: 'pwsh', name: 'PowerShell 7', kind: 'shell', follow: 'none' },
  cmd: { id: 'cmd', name: '명령 프롬프트', kind: 'shell', follow: 'none' },
};
const localTarget = targets[tab];
let snapshot = { status: 'connected', directory: null as string | null, message: '' };
const listeners = new Set<() => void>();
window.__followRemoteDirectory = (path) => {
  snapshot = { ...snapshot, directory: path };
  listeners.forEach((notify) => notify());
};
// The parts of a terminal tab that the sidebar's file view and the folder actions read.
const session = {
  kind: localTarget ? 'local' : tab === 'ftp' ? 'ftp' : 'ssh',
  tabId: 'tab-1',
  connectionId: 'connection-1',
  localTarget,
  profile: {
    id: 'p1',
    name: 'web',
    host: 'web.example.com',
    username: 'u',
    protocol: tab === 'ftp' ? 'ftp' : 'ssh',
    tmuxSession: tab === 'tmux' ? 'main' : undefined,
  },
  subscribe: (notify: () => void) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  },
  snapshot: () => snapshot,
  wantsDirectoryFollow: () => params.has('follow'),
  canTypeDirectoryHook: false,
  fileLocation: () => record.location ?? undefined,
  rememberFileLocation: (path: string) => void (record.location = path),
  notice: (message: string) => void record.notices.push(message),
  view: { snapshot: () => ({}) },
  programStatus: { subscribe: () => () => {}, snapshot: () => undefined },
  terminal: { paste: (text: string) => void record.pasted.push(text), focus: () => {} },
} as unknown as TerminalSession;

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { SidebarFiles } = await import('../../../src/app/SidebarFiles');
const { FtpPane } = await import('../../../src/features/files/FtpPane');
applyTheme(getCurrentTheme());
const terminal = folderTerminal(
  (from, opening) => void record.opened.push([from.tabId, opening]),
  (place, opening) =>
    void record.opened.push([place.kind === 'local' ? place.target.id : place.profile.id, opening]),
  (shown) => void record.shown.push(shown.kind === 'session' ? shown.tabId : shown.kind),
  [targets.wsl, targets.local],
);
const searching = params.has('search');
const handoff = {
  send: (sent: Handoff) => void record.handoffs.push(sent),
  can: (kind: Handoff['kind']) => searching && kind === 'fileSearch',
};
createRoot(document.getElementById('root')!).render(
  <HandoffContext value={handoff}>
    <div style={{ display: 'flex', height: Number(params.get('height') ?? 480) }}>
      <div
        className="workspace-sidebar"
        style={{ width: Number(params.get('width') ?? 320), display: 'flex' }}
      >
        <div className="sidebar-file-panel">
          <SidebarFiles
            session={tab === 'none' ? undefined : session}
            showConnections={() => {}}
            analyzeFolder={() => {}}
            startAgent={(folder) => void record.agents.push(folder)}
            agentHere={(from, agent, folder) =>
              void record.agents.push(`${agent} ${from ? from.tabId : 'pc'} ${folder}`)
            }
            openChat={(folder) => void record.chats.push(folder)}
            favorite={(from, folder) =>
              void record.favorites.push(`${from ? from.tabId : 'pc'} ${folder}`)
            }
            terminal={terminal}
            openFile={() => {}}
          />
        </div>
      </div>
      {/* An FTP tab shows its files in the tab itself, outside the sidebar's additions. */}
      {tab === 'ftp' && <FtpPane session={session} reconnect={() => {}} />}
    </div>
  </HandoffContext>,
);
