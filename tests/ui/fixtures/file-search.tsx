// Isolated UI fixture: the sidebar's file view, the handoff router and the real tool, file and
// search tabs, with the search answered here. This is not part of the production entry point.
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { folderTerminal } from '../../../src/app/folderActions';
import type { SearchEvent } from '../../../src/features/search/searchState';
import type { Handoff } from '../../../src/lib/handoff';
import type { FileEntry } from '../../../src/features/files/fileList';
import type { LocalTarget, TerminalSession } from '../../../src/features/terminal/session';
import { HandoffContext } from '../../../src/lib/handoff';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __fileSearch: {
      /** Every `file_search_start`, without its channel. */
      starts: Record<string, unknown>[];
      cancels: number;
      /** Sends an event on the latest search's channel. */
      emit(event: SearchEvent): void;
      /** Lets the latest `file_search_start` return. */
      finish(): void;
      /** Files read for a file tab. */
      reads: string[];
      /** Files the search tab opened, with the line asked for. */
      opened: { path: string; pinned: boolean; line: number | null }[];
      /** Hands work over through the router, as the palette does. */
      send(handoff: Handoff): void;
      pasted: string[];
      shown: string[];
      copied: string[];
      /** Times the sidebar was asked to show its file view. */
      sidebar: number;
      failures: string[];
      /** What the tab remembers as the folder of its file view. */
      location: string | null;
    };
  }
}
const record = (window.__fileSearch = {
  starts: [],
  cancels: 0,
  emit: () => {},
  finish: () => {},
  reads: [],
  opened: [],
  send: () => {},
  pasted: [],
  shown: [],
  copied: [],
  sidebar: 0,
  failures: [],
  location: null,
} as unknown as Window['__fileSearch']);
Object.defineProperty(navigator, 'clipboard', {
  value: { writeText: async (text: string) => void record.copied.push(text) },
});

const params = new URLSearchParams(location.search);
/** `ssh`, `local` or `wsl`. */
const tab = params.get('tab') ?? 'ssh';

const entry = (name: string, directory: boolean): FileEntry => ({
  name,
  directory,
  symlink: false,
  size: directory ? null : 12,
  modified: null,
  permissions: null,
});
const tree: Record<string, FileEntry[]> = {
  '/srv/app': [entry('src', true), entry('docs', true), entry('README.md', false)],
  '/srv/app/src': [entry('launch.ts', false), entry('main.ts', false)],
  '/srv/app/docs': [],
};
function listing(asked: string) {
  const path = asked === '.' ? '/srv/app' : asked;
  const entries = tree[path];
  if (!entries) throw '폴더를 열 수 없습니다.';
  return { path, entries };
}

const callbacks = new Map<number, (message: unknown) => void>();
let callbackId = 0;
let channel: { id: number; index: number } | null = null;
let finish = () => {};
record.emit = (event) => {
  if (!channel) throw new Error('no search is running');
  callbacks.get(channel.id)?.({ message: event, index: channel.index++ });
};
record.finish = () => finish();

Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  value: { unregisterListener: (_: string, id: number) => callbacks.delete(id) },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
    transformCallback: (callback: (message: unknown) => void) => {
      const id = ++callbackId;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: (id: number) => callbacks.delete(id),
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === 'plugin:event|listen') return args.handler;
      if (command.startsWith('plugin:event|')) return 0;
      if (command === 'file_search_start') {
        const { onEvent, ...plain } = args;
        record.starts.push(structuredClone(plain));
        channel = { id: (onEvent as { id: number }).id, index: 0 };
        return new Promise((resolve) => (finish = () => resolve(null)));
      }
      if (command === 'file_search_cancel') {
        record.cancels++;
        finish();
        return null;
      }
      if (command === 'local_files_home') return '/srv/app';
      if (command === 'local_files_list' || command === 'sftp_list')
        return listing(String(args.path));
      if (command === 'file_read') {
        record.reads.push(String(args.path));
        // A long file shows whether the tab scrolled to the line asked for.
        const long = /long\.(ts|md)$/.test(String(args.path));
        const text = long
          ? Array.from({ length: 300 }, (_, i) => `줄 ${i + 1}`).join('\n')
          : `내용 ${args.path}\n`;
        return {
          size: text.length,
          modified: null,
          kind: 'text',
          text,
          encoding: 'utf-8',
          lossy: false,
          large: false,
          hash: 'h',
        };
      }
      if (command === 'transfer_list' || command === 'edit_list') return [];
      if (command === 'file_clipboard') return null;
      if (command === 'editor_list') return [];
      // Git status and anything else: the folder is simply not a repository here.
      throw `unexpected ${command}`;
    },
  },
});

const targets: Record<string, LocalTarget> = {
  local: { id: 'default-shell', name: 'zsh', kind: 'shell', follow: 'none' },
  wsl: { id: 'wsl:Ubuntu', name: 'Ubuntu', kind: 'wsl', follow: 'none' },
};
const localTarget = targets[tab];
const snapshot = { status: 'connected', directory: null, message: '' };
// The parts of a terminal tab that the sidebar, the file tabs and the search tab read.
const session = {
  kind: localTarget ? 'local' : 'ssh',
  tabId: 'tab-1',
  connectionId: 'connection-1',
  localTarget,
  profile: {
    id: 'p1',
    name: localTarget ? localTarget.name : 'web',
    host: 'web.example.com',
    username: 'u',
    protocol: 'ssh',
  },
  subscribe: () => () => {},
  snapshot: () => snapshot,
  wantsDirectoryFollow: () => false,
  canTypeDirectoryHook: false,
  fileLocation: () => record.location ?? undefined,
  rememberFileLocation: (path: string) => void (record.location = path),
  notice: () => {},
  view: { snapshot: () => ({}) },
  programStatus: { subscribe: () => () => {}, snapshot: () => undefined },
  terminal: { paste: (text: string) => void record.pasted.push(text), focus: () => {} },
} as unknown as TerminalSession;

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const [
  { useWorkspaceLayout },
  { useFileTabs },
  { useToolTabs },
  { useHandoffRouter },
  { WorkspaceGrid },
  { PlainTab },
  { SidebarFiles },
  { tabKey },
] = await Promise.all([
  import('../../../src/app/useWorkspaceLayout'),
  import('../../../src/app/useFileTabs'),
  import('../../../src/app/useToolTabs'),
  import('../../../src/app/useHandoffRouter'),
  import('../../../src/app/WorkspaceGrid'),
  import('../../../src/app/GroupTabBar'),
  import('../../../src/app/SidebarFiles'),
  import('../../../src/app/workspaceLayout'),
]);

const sessionRef = { kind: 'session', tabId: session.tabId } as const;

function Harness() {
  const workspace = useWorkspaceLayout();
  const sessions = [session];
  const fail = (message: string) => void record.failures.push(message);
  const files = useFileTabs({ workspace, sessions, narrow: false, fail });
  const opener: Pick<typeof files, 'open'> = {
    open: (...args) => {
      const [, path, pinned, , line] = args;
      record.opened.push({ path, pinned, line: line ?? null });
      files.open(...args);
    },
  };
  const folders = folderTerminal(
    () => {},
    () => {},
    (shown) => void record.shown.push(shown.kind === 'session' ? shown.tabId : shown.kind),
    [],
  );
  const tools = useToolTabs({
    workspace,
    profiles: [],
    sessions,
    vaultReady: () => Promise.resolve(true),
    search: { files: opener, folders, showFiles: () => void record.sidebar++, openTab: () => {} },
  });
  const handoff = useHandoffRouter(
    {
      profiles: [],
      showTab: () => false,
      showTransfers: () => false,
      focusWindow: () => Promise.resolve(false),
      tunnels: () => {},
      update: () => {},
      installKey: () => {},
      forwardPort: () => false,
      askAgent: () => {},
      ...tools.handoffTargets,
      apiRequest: () => {},
    },
    fail,
  );
  useEffect(() => {
    record.send = handoff.send;
  });
  const { open: openTab } = workspace;
  useEffect(() => openTab(sessionRef), [openTab]);
  return (
    <HandoffContext value={handoff}>
      <div style={{ display: 'flex', height: '100vh' }}>
        <div className="workspace-sidebar" style={{ width: 300, display: 'flex' }}>
          <div className="sidebar-file-panel">
            <SidebarFiles
              session={session}
              showConnections={() => {}}
              analyzeFolder={() => {}}
              startAgent={() => {}}
              agentHere={() => {}}
              openChat={() => {}}
              favorite={() => {}}
              terminal={folders}
              openFile={files.open}
            />
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <WorkspaceGrid
            workspace={workspace}
            narrow={false}
            order={[sessionRef, ...files.order, ...tools.order]}
            detach={() => {}}
            start={{
              tab: (active, select) => (
                <PlainTab title="시작하기" active={active} select={select} />
              ),
              page: <p>시작 화면</p>,
            }}
            renderTab={(tab, group) => {
              const key = tabKey(tab);
              const active = group.active === key;
              const select = () => workspace.select(group.id, key);
              if (tab.kind === 'tool') return tools.renderTab(tab, active, select);
              if (tab.kind === 'file' || tab.kind === 'diff')
                return files.renderTab(tab, active, select);
              return <PlainTab tabKey={key} title="터미널" active={active} select={select} />;
            }}
            renderCell={(tab, { visible }) => {
              if (tab.kind === 'tool') return tools.renderCell(tab, visible);
              if (tab.kind === 'file' || tab.kind === 'diff') return files.renderCell(tab);
              return <p>터미널 화면</p>;
            }}
          />
        </div>
      </div>
    </HandoffContext>
  );
}

applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(<Harness />);
