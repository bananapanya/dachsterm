// Isolated UI fixture: the real file row, workspace and file tab, with `file_read` answered here.
// This is not part of the production entry point and reads no real file.
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { FileOpenContext } from '../../../src/components/fileOpen';
import type { FileRead } from '../../../src/features/editor/fileRead';
import type { ArchiveListing } from '../../../src/features/editor/preview/archiveModel';
import type { GitFileDiff } from '../../../src/features/editor/gitFileDiff';
import type { GitLinesResult } from '../../../src/features/editor/gitLines';
import type { FilePlace } from '../../../src/features/editor/useGitBase';
import type { GitRow } from '../../../src/features/git/gitViewModel';
import type { BlameRead } from '../../../src/features/git/gitBlame';
import type { ConflictRepo } from '../../../src/features/git/gitConflictStore';
import type { CommitDetail } from '../../../src/features/git/commitGraphModel';
import { notifyGitChange } from '../../../src/lib/gitChanges';
import type { LocalTarget, TerminalSession } from '../../../src/features/terminal/session';
import type { Source } from '../../../src/lib/source';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

type Answer = FileRead | { fail: string };
type WriteAnswer =
  | { status: 'saved'; hash: string; notice: string | null }
  | { status: 'conflict'; hash: string | null }
  | { fail: string };

declare global {
  interface Window {
    __fileTab: {
      /** By path, or `path|large` and `path|<encoding>` for a read with that option. */
      files: Record<string, Answer>;
      status: 'connected' | 'closed';
      calls: { path: string; options: { large: boolean; encoding: string | null } }[];
      opened: string[];
      /** The folders whose rows asked to open or close. */
      toggled?: string[];
      /** Every `file_write`, in order. */
      writes: { path: string; content: string; encoding: string; baseHash: string | null }[];
      /** Answers for the next writes; after these, each write saves as `saved-N`. */
      answers: WriteAnswer[];
      /** Suspend just the next file_write until the test releases it. */
      holdWrite?: boolean;
      /** `confirmWindowClose`, what closing the window asks. */
      closeWindow?: () => Promise<boolean>;
      /** By `<compare kind>:<path>`. */
      diffs?: Record<string, GitFileDiff | { fail: string }>;
      diffCalls?: Record<string, unknown>[];
      openDiff?: (row: GitRow, pinned: boolean) => void;
      /** What the Git view tells open tabs after it changed the repository. */
      notifyIndex?: () => void;
      /** No terminal tab at all, and the real tools menu with the start page beside it. */
      noSession?: boolean;
      /** Answers for the next `local_file_pick`; null is a closed picker. */
      picks?: (string | null | { fail: string })[];
      targets?: LocalTarget[];
      /** The `source` of every `file_read` and `file_write`. */
      sources?: Source[];
      /** What `fail` was told. */
      failures?: string[];
      /** Every request to open a file in this computer's program for it: the command and its arguments. */
      defaults?: { command: string; args: Record<string, unknown> }[];
      /** Makes those requests fail with this message. */
      defaultFail?: string;
      /**
       * `archive_list` answers by path. `wait` reports that many entries and then holds its
       * answer until `__archiveRelease`, or until `archive_cancel` refuses it.
       */
      archives?: Record<
        string,
        ArchiveListing | { fail: string } | { wait: ArchiveListing; progress: number }
      >;
      /** `archive_entry_read` answers by `<archive>|<entry>`, with `|large` or `|<encoding>` added. */
      entries?: Record<string, Answer>;
      /** What `archive_entry_export` answers: where it saved, null for a closed dialog. */
      exported?: string | null | { fail: string };
      /** The tab menu's "read again", for the tab that has the focus. */
      reloadFocused?: () => void;
      /** `git_blame` answers by path (GV.3). `wait` holds the answer until `git_blame_cancel`. */
      blames?: Record<string, BlameRead | { fail: string } | { wait: true }>;
      /** Every `git_blame` and `git_blame_cancel`, in order. */
      blameCalls?: { command: string; args: Record<string, unknown> }[];
      /** `git_commit_detail` answers by hash. */
      details?: Record<string, CommitDetail>;
      /** Every archive command, in order, without its channel. */
      archiveCalls?: { command: string; args: Record<string, unknown> }[];
      /** Every `git_apply` (GV.1's chosen lines), in order. */
      applies?: Record<string, unknown>[];
      /** Answers for the next `git_apply`; after these, each is done. */
      applyAnswers?: GitLinesResult[];
      /** What a Git view would have told the tabs about repositories and their operations (GV.8). */
      conflictRepos?: ConflictRepo[];
      /** `git_file_place` answers by path (GV.2); a path not here fails. */
      places?: Record<string, FilePlace | { fail: string }>;
      /** The path of every `git_file_place`, in order. */
      placeCalls?: string[];
    };
    /** Lets a waiting `archive_list` answer. */
    __archiveRelease?: () => void;
    __releaseWrite?: () => void;
    __pwned?: boolean;
    __fileTabEnd?: () => void;
  }
}

const state = window.__fileTab;
state.calls = [];
state.opened = [];
state.writes = [];
Object.defineProperty(window, 'isTauri', { value: true });
const callbacks = new Map<number, (message: unknown) => void>();
let waitingList: { answer: () => void; refuse: (message: string) => void } | null = null;
window.__archiveRelease = () => waitingList?.answer();

/** The archive commands, answered from `archives`, `entries` and `exported`. */
async function archiveCommand(command: string, args: Record<string, unknown>) {
  const { onProgress, ...plain } = args;
  (state.archiveCalls ??= []).push({ command, args: structuredClone(plain) });
  if (command === 'archive_cancel') {
    waitingList?.refuse('압축 파일 읽기를 중지했습니다.');
    return null;
  }
  if (command === 'archive_list') {
    const answer = state.archives?.[args.path as string];
    if (!answer) throw `unexpected archive ${args.path}`;
    if ('fail' in answer) throw answer.fail;
    if (!('wait' in answer)) return structuredClone(answer);
    callbacks.get((onProgress as { id: number }).id)?.({ message: answer.progress, index: 0 });
    return new Promise((resolve, reject) => {
      waitingList = {
        answer: () => resolve(structuredClone(answer.wait)),
        refuse: reject,
      };
    }).finally(() => {
      waitingList = null;
    });
  }
  if (command === 'archive_entry_export') {
    const answer = state.exported;
    if (answer === undefined) throw 'unexpected export';
    if (answer && typeof answer === 'object') throw answer.fail;
    return answer;
  }
  const options = args.options as Window['__fileTab']['calls'][number]['options'];
  const key = `${args.path}|${args.entry}`;
  const answer =
    (options.large && state.entries?.[`${key}|large`]) ||
    (options.encoding && state.entries?.[`${key}|${options.encoding}`]) ||
    state.entries?.[key];
  if (!answer) throw `unexpected entry ${key}`;
  if ('fail' in answer) throw answer.fail;
  return structuredClone(answer);
}

Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    transformCallback: (callback: (message: unknown) => void) => {
      const id = callbacks.size + 1;
      callbacks.set(id, callback);
      return id;
    },
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command.startsWith('archive_')) return archiveCommand(command, args);
      if (command === 'git_blame' || command === 'git_blame_cancel') {
        (state.blameCalls ??= []).push({ command, args: structuredClone(args) });
        if (command === 'git_blame_cancel') return null;
        const answer = state.blames?.[args.path as string];
        if (!answer) throw `unexpected blame of ${args.path}`;
        if ('fail' in answer) throw answer.fail;
        if ('wait' in answer) return new Promise(() => {});
        return structuredClone(answer);
      }
      if (command === 'git_commit_detail') {
        const answer = state.details?.[args.hash as string];
        if (!answer) throw `unexpected commit ${args.hash}`;
        return structuredClone(answer);
      }
      if (command === 'url_open') {
        state.opened.push(args.url as string);
        return null;
      }
      if (command === 'local_file_pick') {
        const pick = state.picks?.shift();
        if (pick === undefined) throw 'unexpected file picker';
        if (typeof pick === 'object' && pick) throw pick.fail;
        return pick;
      }
      if (command === 'local_targets') return { targets: state.targets ?? [], warning: null };
      if (command === 'edit_open_default' || command === 'local_files_open_default') {
        (state.defaults ??= []).push({ command, args });
        if (state.defaultFail) throw state.defaultFail;
        return null;
      }
      if (command === 'file_read' || command === 'file_write')
        state.sources?.push(args.source as Source);
      if (command === 'file_write') {
        const write = args as Window['__fileTab']['writes'][number];
        state.writes.push(write);
        if (state.holdWrite) {
          state.holdWrite = false;
          await new Promise<void>((resolve) => (window.__releaseWrite = resolve));
        }
        const answer = state.answers.shift() ?? {
          status: 'saved' as const,
          hash: `saved-${state.writes.length}`,
          notice: null,
        };
        if ('fail' in answer) throw answer.fail;
        return answer;
      }
      if (command === 'git_file_place') {
        (state.placeCalls ??= []).push(args.path as string);
        const answer = state.places?.[args.path as string];
        if (!answer) throw `unexpected place of ${args.path}`;
        if ('fail' in answer) throw answer.fail;
        return structuredClone(answer);
      }
      if (command === 'git_apply') {
        (state.applies ??= []).push(structuredClone(args));
        return state.applyAnswers?.shift() ?? { kind: 'done', commands: [] };
      }
      if (command === 'git_file_diff') {
        state.diffCalls?.push(args);
        const answer = state.diffs?.[`${(args.compare as { kind: string }).kind}:${args.path}`];
        if (!answer) throw `unexpected diff of ${args.path}`;
        if ('fail' in answer) throw answer.fail;
        return structuredClone(answer);
      }
      if (command !== 'file_read') throw `unexpected ${command}`;
      const path = args.path as string;
      const options = args.options as Window['__fileTab']['calls'][number]['options'];
      state.calls.push({ path, options });
      const answer =
        (options.large && state.files[`${path}|large`]) ||
        (options.encoding && state.files[`${path}|${options.encoding}`]) ||
        state.files[path];
      if ('fail' in answer) throw answer.fail;
      return structuredClone(answer);
    },
  },
});

// A stand-in for the part of a terminal session the file tabs read. Like the real one, its
// snapshot is the same object until something changes.
let snapshot = { status: state.status };
const sessionListeners = new Set<() => void>();
const session = {
  tabId: 't1',
  kind: 'ssh',
  connectionId: 'c1',
  profile: { id: 'p1', protocol: 'ssh', name: '서버' },
  subscribe: (listener: () => void) => {
    sessionListeners.add(listener);
    return () => sessionListeners.delete(listener);
  },
  snapshot: () => snapshot,
} as unknown as TerminalSession;
window.__fileTabEnd = () => {
  snapshot = { status: 'closed' };
  sessionListeners.forEach((listener) => listener());
};

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const [{ useWorkspaceLayout }, { useFileTabs }, { WorkspaceGrid }, { PlainTab }, { FileTreeRow }] =
  await Promise.all([
    import('../../../src/app/useWorkspaceLayout'),
    import('../../../src/app/useFileTabs'),
    import('../../../src/app/WorkspaceGrid'),
    import('../../../src/app/GroupTabBar'),
    import('../../../src/features/files/fileTree'),
  ]);
const { tabKey } = await import('../../../src/app/workspaceLayout');
const { HeaderMenus } = await import('../../../src/app/HeaderTools');
const noSession = !!state.noSession;
const noop = () => {};

const { publishConflictRepo } = await import('../../../src/features/git/gitConflictStore');
state.conflictRepos?.forEach(publishConflictRepo);

state.notifyIndex = () =>
  notifyGitChange({
    kind: 'index',
    source: { kind: 'ssh', connectionId: 'c1' },
    root: '/srv/app',
  });

function Harness() {
  const workspace = useWorkspaceLayout();
  const { open: openTab } = workspace;
  const files = useFileTabs({
    workspace,
    sessions: noSession ? [] : [session],
    narrow: false,
    fail: (message) => (state.failures ??= []).push(message),
  });
  useEffect(() => {
    if (!noSession) openTab({ kind: 'session', tabId: 't1' });
  }, [openTab]);
  useEffect(() => {
    state.closeWindow = files.confirmWindowClose;
    state.reloadFocused = () => files.reload(workspace.focusedGroup.active);
    state.openDiff = (row, pinned) => files.openDiff(session, row, '/srv/app', pinned);
  });
  const focusedKey = workspace.focusedGroup.active;
  const focusedTab = workspace.focusedGroup.tabs.find((tab) => tabKey(tab) === focusedKey);
  const row = (path: string) => ({
    name: path.slice(1),
    label: path.slice(1),
    path,
    directory: path.endsWith('/'),
    symlink: path.endsWith('.link'),
    size: 1,
    modified: null,
    permissions: null,
    depth: 0,
    expanded: false,
  });
  return (
    <div style={{ display: 'flex', height: '100vh' }}>
      <div style={{ width: 200 }} aria-label="파일 목록">
        {noSession && (
          <HeaderMenus
            sidebarOpen={false}
            toggleSidebar={noop}
            run={(id) => id === 'tool.editor' && files.pickDocument()}
            activeTool={null}
            activeGame={null}
            preview={noop}
          />
        )}
        <FileOpenContext.Provider value={(path, pinned) => files.open(session, path, pinned)}>
          {Object.keys(state.files)
            .filter((path) => !path.includes('|'))
            .map((path) => (
              <FileTreeRow
                key={path}
                row={row(path)}
                selected={false}
                toggle={() => (state.toggled ??= []).push(path)}
                enter={() => document.body.setAttribute('data-panel-open', path)}
              />
            ))}
        </FileOpenContext.Provider>
      </div>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <WorkspaceGrid
          workspace={workspace}
          narrow={false}
          order={[
            ...(noSession ? [] : [{ kind: 'session', tabId: 't1' } as const]),
            ...files.order,
          ]}
          detach={() => {}}
          start={
            noSession
              ? {
                  tab: (active, select) => (
                    <PlainTab title="시작하기" active={active} select={select} />
                  ),
                  page: <p>시작 화면</p>,
                }
              : undefined
          }
          renderTab={(tab, group) => {
            const key = tabKey(tab);
            const active = group.active === key;
            const select = () => workspace.select(group.id, key);
            return tab.kind === 'file' || tab.kind === 'diff' ? (
              files.renderTab(tab, active, select)
            ) : (
              <PlainTab tabKey={key} title="터미널" active={active} select={select} />
            );
          }}
          renderCell={(tab) =>
            tab.kind === 'file' || tab.kind === 'diff' ? files.renderCell(tab) : <p>터미널 화면</p>
          }
        />
      </div>
      <footer aria-label="상태바" style={{ position: 'fixed', right: 0, bottom: 0, zIndex: 100 }}>
        {files.status(focusedTab)}
      </footer>
      {files.dialog}
    </div>
  );
}

applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(<Harness />);
