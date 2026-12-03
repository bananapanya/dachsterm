// Isolated UI fixture. This is not part of the production entry point.
import { createRoot } from 'react-dom/client';
import { FileDecorationsContext } from '../../../src/components/fileDecorations';
import { FileOpenContext } from '../../../src/components/fileOpen';
import type { FileEntry } from '../../../src/features/files/fileList';
import type { TerminalSession } from '../../../src/features/terminal/session';
import { workspaceFolders } from '../../../src/lib/workspaceFolders';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    /** Folders the app's own folder action was run on. */
    __chatHere: string[];
    /** Files opened in a tab, and whether the tab was pinned. */
    __opened: [string, boolean][];
    __copied: string[];
  }
}
window.__chatHere = [];
window.__opened = [];
window.__copied = [];
Object.defineProperty(navigator, 'clipboard', {
  value: { writeText: async (text: string) => void window.__copied.push(text) },
});

const entry = (name: string, directory: boolean): FileEntry => ({
  name,
  directory,
  symlink: false,
  size: directory ? null : 12,
  modified: null,
  permissions: null,
});

/** A file changed on 2026-03-04 15:07 in this computer's zone. */
const dated = (name: string, size: number): FileEntry => ({
  ...entry(name, false),
  size,
  modified: new Date(2026, 2, 4, 15, 7).getTime() / 1000,
});

// A folder per path; anything else is missing.
const deep = '/home/u/project/src/components/very-long-folder-name/deeper';
const tree: Record<string, FileEntry[]> = {
  '/': [entry('home', true)],
  '/home': [entry('u', true)],
  '/home/u': [
    entry('project', true),
    entry('notes.txt', false),
    entry('.config', true),
    entry('my dir', true),
    entry('한글폴더'.normalize('NFD'), true),
  ],
  '/home/u/.config': [],
  '/home/u/my dir': [],
  [`/home/u/${'한글폴더'.normalize('NFD')}`]: [entry('문서.txt'.normalize('NFD'), false)],
  '/home/u/project': [entry('src', true), entry('README.md', false), entry('reports', true)],
  '/home/u/project/reports': [
    dated('report-2026-final-version-for-the-quarterly-review.xlsx', 2048),
    dated('backup-of-the-whole-site-before-the-migration.tar.gz', 4096),
    dated('.env.production-settings-for-the-web-servers', 64),
  ],
  '/home/u/project/src': [entry('components', true), entry('main.ts', false)],
  '/home/u/project/src/components': [entry('very-long-folder-name', true)],
  '/home/u/project/src/components/very-long-folder-name': [entry('deeper', true)],
  [deep]: [],
};

Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    // The panel listens for OS file drops on its window.
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
    transformCallback: () => 0,
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command.startsWith('plugin:event|')) return 0;
      if (command === 'local_files_home') return '/home/u';
      if (command === 'local_files_list') {
        // The backend reports the folder without a trailing separator.
        // The folder above, as the up button and Alt+Up ask for it.
        const path = String(args.path)
          .replace(/(.)\/+$/, '$1')
          .replace(/\/[^/]+\/\.\.$/, '')
          .replace(/^$/, '/');
        const entries = tree[path];
        if (!entries) throw '폴더를 열 수 없습니다.';
        return { path, entries };
      }
      throw `unexpected ${command}`;
    },
  },
});

// The part of a local shell tab the panel reads. Following the shell's folder is off.
const snapshot = { status: 'connected', directory: null, message: '' };
const session = {
  kind: 'local',
  connectionId: 'local-1',
  profile: { protocol: 'ssh', name: 'zsh' },
  subscribe: () => () => {},
  snapshot: () => snapshot,
  wantsDirectoryFollow: () => false,
  canTypeDirectoryHook: () => false,
  // `?start=` opens another folder than the home folder.
  fileLocation: () => new URLSearchParams(location.search).get('start'),
  rememberFileLocation: () => {},
} as unknown as TerminalSession;

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { LocalFilePanel } = await import('../../../src/features/files/LocalFilePanel');
applyTheme(getCurrentTheme());
// `?named=` opens a named workspace with that folder of this shell, for the address bar's list.
const named = new URLSearchParams(location.search).get('named');
if (named)
  workspaceFolders.set({
    id: 'w1',
    name: '운영',
    folders: [{ name: '로그', place: { kind: 'local', targetId: 'default-shell' }, path: named }],
  });
// `?width=` narrows the panel, for the address bar's folding.
const width = Number(new URLSearchParams(location.search).get('width') ?? 320);
createRoot(document.getElementById('root')!).render(
  <FileDecorationsContext.Provider
    value={{
      mark: () => undefined,
      listed: () => {},
      folderActions: (path) => [
        { label: '여기서 채팅 열기', run: () => window.__chatHere.push(path) },
      ],
    }}
  >
    <FileOpenContext.Provider value={(path, pinned) => void window.__opened.push([path, pinned])}>
      <div className="workspace-sidebar" style={{ width, height: 480, display: 'flex' }}>
        <div className="sidebar-file-panel">
          <LocalFilePanel
            session={session}
            target={{ id: 'default-shell', name: 'zsh', kind: 'shell', follow: 'none' }}
          />
        </div>
      </div>
    </FileOpenContext.Provider>
  </FileDecorationsContext.Provider>,
);
