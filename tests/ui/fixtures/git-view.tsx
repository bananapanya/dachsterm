// Isolated UI fixture. This is not part of the production entry point or an SSH test.
import { createRoot } from 'react-dom/client';
import type { CommitDetail, GitGraphResult } from '../../../src/features/git/commitGraphModel';
import type { FileLog } from '../../../src/features/git/fileHistory';
import type { DiffBase } from '../../../src/features/git/gitDiff';
import type { GitRow, GitViewResult } from '../../../src/features/git/gitViewModel';
import type { GitApplyResult } from '../../../src/features/git/gitWrite';
import type { StashList } from '../../../src/features/git/gitManage';
import type { RemoteList } from '../../../src/features/git/gitRemote';
import type { WorktreeCheck, WorktreeList } from '../../../src/features/git/gitWorktree';
import type { RunningAgent } from '../../../src/lib/agentSessions';
import type { TerminalSession } from '../../../src/features/terminal/session';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __gitView: {
      result: GitViewResult;
      graph: GitGraphResult;
      /** A commit's detail, or a message to fail with. */
      detail: CommitDetail | string;
      tab: 'ssh' | 'local' | 'ftp' | 'none';
      status: 'connected' | 'closed';
      directory: string | null;
      reviewable: boolean;
      reviewed: number;
      /** The bases the review opened on, `null` for the working tree, then the folder if any. */
      reviewBases?: [DiffBase | null, string | null][];
      /** Gives the view the app's own review links, so a tab's kind decides them. */
      appLinks?: boolean;
      /** `git_file_log`'s answer, or a message to fail with. */
      fileLog?: FileLog | string;
      calls: { command: string; args: Record<string, unknown> }[];
      /** What `git_apply` answers, when it is not simply done. */
      applyResult?: GitApplyResult;
      /** Answers for the next `git_apply` calls, in order, before `applyResult`. */
      applyResults?: GitApplyResult[];
      /** `git_stash_list`'s answer; none when absent. */
      stashes?: StashList;
      /** `git_tag_list`'s tags. */
      tags?: string[];
      /** `git_worktree_list`'s answer; one worktree when absent. */
      worktrees?: WorktreeList;
      /** `git_worktree_check`'s answer, or a message to fail with. */
      worktreeCheck?: WorktreeCheck | string;
      /** The branches `git_refs` says a worktree has checked out, as full refs. */
      checkedOut?: string[];
      /** Gives the view worktree links, whose uses are recorded in `linked`. */
      links?: boolean;
      /** The terminal tabs a worktree link reports inside any folder. */
      tabsWithin?: string[];
      /** What the agent monitor shares as running. */
      agents?: RunningAgent[];
      linked?: string[];
      /** The terminal's screen: `alternate` while a full-screen program runs. */
      buffer: 'normal' | 'alternate';
      /** What the view typed in the terminal. */
      sent: string[];
      /** `git_remote_list`'s answer, or a message to fail with; none when absent (GV.7). */
      remotes?: RemoteList | string;
      /** `git_view`'s answer for other folders than the tab's. */
      views?: Record<string, GitViewResult>;
      /** A local tab's shell, when not WSL. */
      localTarget?: { id: string; kind: 'shell' | 'wsl' };
      /** The folders the view sent the file view to. */
      addressed?: string[];
      /**
       * The tabs the view asked for: `file:<path>`, `diff:<group>:<path>`, `commit:<hash>:<path>`
       * or `compare:<left>:<right>:<old path>:<path>`, then if pinned.
       */
      opens: [string, boolean][];
    };
    /** The tab drops its connection and comes back with a new connection ID. */
    __gitReconnect: () => void;
    /** Asks for a file's history on the tab's source, as a file tab or file panel row does. */
    __gitHistory: (folder: string, path: string) => void;
  }
}

const state = window.__gitView;
state.calls = [];
state.reviewed = 0;
state.sent = [];
state.opens = [];
state.reviewBases = [];
Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    invoke: async (command: string, args: Record<string, unknown>) => {
      state.calls.push({ command, args });
      if (command === 'git_view')
        return structuredClone(state.views?.[args.folder as string] ?? state.result);
      if (command === 'git_remote_list') {
        if (typeof state.remotes === 'string') throw state.remotes;
        return structuredClone(state.remotes ?? { remotes: [], truncated: false });
      }
      if (command === 'git_status') return { kind: 'notRepo', detail: '' };
      if (command === 'git_graph') return structuredClone(state.graph);
      if (command === 'git_file_log') {
        if (typeof state.fileLog === 'string') throw state.fileLog;
        return structuredClone(state.fileLog ?? { kind: 'notRepo', detail: '' });
      }
      if (command === 'git_commit_detail') {
        if (typeof state.detail === 'string') throw state.detail;
        return structuredClone(state.detail);
      }
      if (
        ['clipboard_write_text', 'files_reveal', 'local_files_edit', 'edit_start'].includes(command)
      )
        return null;
      if (command === 'git_apply')
        return (
          state.applyResults?.shift() ??
          state.applyResult ?? { kind: 'done', commands: ['git add -A'] }
        );
      if (command === 'git_stash_list')
        return structuredClone(state.stashes ?? { stashes: [], truncated: false });
      if (command === 'git_tag_list') return { tags: state.tags ?? [], truncated: false };
      if (command === 'git_worktree_list')
        return structuredClone(
          state.worktrees ?? {
            worktrees: [
              {
                path: '/srv/app',
                branch: 'main',
                main: true,
                current: true,
                locked: false,
                prunable: false,
                changes: null,
                ahead: null,
                behind: null,
              },
            ],
          },
        );
      if (command === 'git_worktree_check') {
        if (typeof state.worktreeCheck === 'string') throw state.worktreeCheck;
        return structuredClone(
          state.worktreeCheck ?? { changes: 0, links: [], linkCount: 0, linkError: null },
        );
      }
      if (command === 'git_refs')
        return {
          root: '/srv/app',
          worktrees: (state.checkedOut ?? []).map((branch) => ({ path: '/x', branch })),
          refs: ['refs/heads/main', 'refs/heads/feat', 'refs/remotes/origin/only-remote'],
          truncated: false,
        };
      throw `unexpected ${command}`;
    },
  },
});

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

// A stand-in for the part of a terminal session the view reads.
const session = {
  kind: state.tab === 'none' ? 'ssh' : state.tab,
  connectionId: 'c1',
  profile: { protocol: state.tab === 'ftp' ? 'ftp' : 'ssh', name: '서버' },
  localTarget:
    state.tab === 'local' ? (state.localTarget ?? { id: 'wsl:U', kind: 'wsl' }) : undefined,
  terminal: { focus: () => {}, buffer: { active: { type: state.buffer } } },
  // The view types for this tab alone, never for the input group.
  sendOwn: (data: string) => state.sent.push(data),
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  snapshot: () => ({ status: state.status, directory: state.directory }),
  programStatus: { subscribe: () => () => {}, snapshot: () => undefined },
} as unknown as TerminalSession;

window.__gitReconnect = () => {
  state.status = 'closed';
  notify();
  setTimeout(() => {
    (session as unknown as { connectionId: string }).connectionId = 'c2';
    state.status = 'connected';
    notify();
  }, 50);
};

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { GitView } = await import('../../../src/features/git/GitView');
const { FileHistoryHost } = await import('../../../src/features/git/FileHistoryPanel');
const { gitLinks } = await import('../../../src/app/gitLinks');
const { requestFileHistory } = await import('../../../src/lib/fileHistoryRequest');
const { sessionSource } = await import('../../../src/features/terminal/sessionKind');
window.__gitHistory = (folder, path) =>
  requestFileHistory({ source: sessionSource(session)!, folder, path });
const { onAddressRequest } = await import('../../../src/lib/addressRequest');
state.addressed = [];
if (state.tab !== 'none' && state.tab !== 'ftp')
  onAddressRequest(sessionSource(session)!, (request) => {
    if (request.kind === 'go') state.addressed!.push(request.folder);
  });
const { useShareRunningAgents } = await import('../../../src/lib/agentSessions');
state.linked = [];
const link = (what: string) => (path: string, extra?: string) =>
  state.linked!.push([what, path, extra].filter(Boolean).join(':'));
const reviewed = (base?: DiffBase, folder?: string) => {
  state.reviewed += 1;
  state.reviewBases!.push([base ?? null, folder ?? null]);
};
// The app's own links: the review opens wherever the tab's kind allows it.
const app = gitLinks({
  tabs: [session],
  reviews: { open: (_tab, folder, base) => reviewed(base, folder) },
  agent: { here: () => {} },
  workspace: { open: () => {} },
  tools: { open: () => {} },
  savedProfile: (tab) => tab.profile,
});
const terminal = { openHere: () => {}, insertPath: () => {}, openOnPc: () => {} };
const worktrees = state.appLinks
  ? app.worktrees(session, terminal)
  : state.links
    ? {
        machine: 'ssh:c1',
        style: 'posix' as const,
        terminal: link('terminal'),
        agent: link('agent'),
        review: link('review'),
        tabsWithin: () => state.tabsWithin ?? [],
        goToSession: (session: RunningAgent) => state.linked!.push(`session:${session.sessionId}`),
      }
    : undefined;
function Agents() {
  useShareRunningAgents(state.agents ?? null);
  return null;
}
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  <div className="workspace-sidebar" style={{ width: 300, height: 480, display: 'flex' }}>
    <div className="sidebar-file-panel">
      <Agents />
      <FileHistoryHost
        session={state.tab === 'none' ? undefined : session}
        openers={{
          openCommitFile: (file, origin, _root, pinned) =>
            state.opens.push([`commit:${origin.hash}:${origin.parent}:${file.path}`, pinned]),
          openCompare: (file, left, right, _root, pinned) =>
            state.opens.push([`compare:${left}:${right}:${file.oldPath}:${file.path}`, pinned]),
        }}
      >
        <GitView
          showConnections={() => state.linked!.push('connections')}
          worktrees={worktrees}
          session={state.tab === 'none' ? undefined : session}
          review={state.appLinks ? app.review(session) : state.reviewable ? reviewed : undefined}
          openFile={(path, pinned) => state.opens.push([`file:${path}`, pinned])}
          openDiff={(row: GitRow, _root, pinned) =>
            state.opens.push([`diff:${row.group}:${row.path}`, pinned])
          }
          openCommitFile={(file, origin, _root, pinned) =>
            state.opens.push([`commit:${origin.hash}:${origin.parent}:${file.path}`, pinned])
          }
        />
      </FileHistoryHost>
    </div>
  </div>,
);
