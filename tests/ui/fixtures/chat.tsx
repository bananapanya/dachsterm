// Isolated UI fixture. This is not part of the production entry point.
import { createRoot } from 'react-dom/client';
import type { GitRefs } from '../../../src/features/chat/chatGit';
import type { ChatEvent } from '../../../src/features/chat/chatState';
import type { Profile } from '../../../src/lib/ipc';
import type { SignEvent } from '../../../src/lib/signRequests';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __chat: { calls: { command: string; args: Record<string, unknown> }[] };
    /** The terminal connection a server chat shares, or null while it is down. */
    __via: string | null;
    /** Sends events to the chat as the backend would. */
    __chatEmit: (events: ChatEvent[]) => void;
    /** Sends a state to the chat's own login connection. */
    __linkEmit: (status: string, message: string) => void;
    /** Sends a request or notice of a forwarding connection to the chat's own login (AC.11). */
    __linkSend: (event: SignEvent) => void;
    /** Opens the find box, as the tab menu's entry does. */
    __chatFind: () => void;
    /** The chat folder's repository (AC.13); null is a folder that is none. */
    __git: GitRefs | null;
    /** Why switching branches fails, or empty when it works. */
    __checkoutProblem: string;
    /** How long a switch of branch takes, in ms, for what is done meanwhile. */
    __checkoutDelay: number;
  }
}
window.__chat = { calls: [] };
window.__git = {
  root: '/Users/me/work/app',
  worktrees: [
    { path: '/Users/me/work/app', branch: 'refs/heads/dev' },
    { path: '/Users/me/work/app-fix', branch: 'refs/heads/fix' },
  ],
  refs: ['refs/heads/dev', 'refs/heads/fix', 'refs/heads/main', 'refs/remotes/origin/feat/x'],
  truncated: false,
};
window.__checkoutProblem = '';
window.__checkoutDelay = 0;
/** A red dot, for an attachment that is a picture. */
const picture =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const query = new URLSearchParams(location.search);
// `own`: no terminal to share, so a server chat logs in on its own.
window.__via = query.has('own') ? null : 'terminal-1';
// A server chat from the history (AC.9): its runner is read again from the start.
const reopen = query.has('reopen');
const ssh = query.has('ssh') || reopen;
const program = query.has('codex') ? 'codex' : 'claude';

const callbacks = new Map<number, (message: unknown) => void>();
let nextCallback = 1;
let channel = 0;
let sent = 0;
let link = 0;
let linkSent = 0;
window.__linkEmit = (status, message) =>
  callbacks.get(link)?.({ message: { type: 'state', status, message }, index: linkSent++ });
window.__linkSend = (event) => callbacks.get(link)?.({ message: event, index: linkSent++ });
window.__chatEmit = (events) => {
  // Tauri orders channel messages by an index, so each one needs the next number.
  for (const event of events) callbacks.get(channel)?.({ message: event, index: sent++ });
};

Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    // The composer listens for OS file drops on its window.
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
    transformCallback: (callback: (message: unknown) => void) => {
      const id = nextCallback++;
      callbacks.set(id, callback);
      return id;
    },
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command.startsWith('plugin:event|')) return 0;
      const { onEvent, ...plain } = args;
      window.__chat.calls.push({ command, args: plain });
      if (command === 'chat_pick_files') return ['/Users/me/work/app/notes.txt'];
      if (command === 'prompt_files_inspect')
        return (plain.paths as string[]).map((path) => ({
          name: path.split('/').at(-1),
          size: 1200,
        }));
      if (command === 'prompt_clipboard_inspect')
        return { item: { name: 'clipboard.png', size: 20480 }, digest: 'seen' };
      if (command === 'chat_git_refs') {
        if (!window.__git) throw 'not a git repository';
        return window.__git;
      }
      if (command === 'chat_checkout') {
        const wait = window.__checkoutDelay;
        if (wait) await new Promise((done) => setTimeout(done, wait));
        if (window.__checkoutProblem) throw window.__checkoutProblem;
        const branch = `refs/heads/${plain.branch as string}`;
        const git = window.__git!;
        window.__git = {
          ...git,
          refs: git.refs.includes(branch) ? git.refs : [...git.refs, branch],
          worktrees: git.worktrees.map((w, i) => (i ? w : { ...w, branch })),
        };
        return null;
      }
      if (command === 'chat_files')
        return {
          files: ['README.md', 'src/main.ts', 'src/chat/ChatPane.tsx', 'docs/my notes.md'],
          truncated: false,
        };
      if (command === 'chat_attachment_picture')
        return plain.digest || /\.png$/.test((plain.path as string | null) ?? '') ? picture : null;
      if (command === 'chat_pick_folder') return '/Users/me/work/picked';
      if (command === 'chat_clipboard_local') return '/tmp/dachsterm-chat/clipboard-1.png';
      // A folder that is not there: the agent cannot start in it.
      if (command === 'chat_start_local' && plain.folder === '/nowhere')
        throw '폴더를 찾을 수 없습니다.';
      if (['chat_start_local', 'chat_start', 'chat_attach', 'chat_reopen'].includes(command)) {
        // Each reading is a new channel, and Tauri numbers its messages from zero.
        channel = (onEvent as { id: number }).id;
        sent = 0;
        return null;
      }
      if (command === 'chat_open') {
        link = (onEvent as { id: number }).id;
        linkSent = 0;
        return null;
      }
      if (
        [
          'chat_send',
          'chat_interrupt',
          'chat_close',
          'chat_disconnect',
          'chat_context',
          'chat_set_model',
          'chat_set_effort',
          'chat_set_mode',
          'chat_set_output_style',
          'chat_usage',
          'chat_set_ultracode',
          'chat_answer',
          'clipboard_write_text',
          'agent_sign_reply',
        ].includes(command)
      )
        return null;
      throw `unexpected ${command}`;
    },
  },
});

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { ChatSession } = await import('../../../src/features/chat/chatSession');
// The cell the app shows: the pane with the requests of the chat's own login (AC.11).
const { ChatCell } = await import('../../../src/app/ChatCell');
applyTheme(getCurrentTheme());
const session = ssh
  ? new ChatSession(
      {
        kind: 'ssh',
        profile: {
          id: 'p1',
          name: 'web01',
          host: 'web01.example',
          port: 22,
          username: 'me',
        } as Profile,
        via: () => window.__via,
      },
      '/srv/app',
      'claude',
      undefined,
      reopen
        ? { id: '6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c', reopen: true, session: '' }
        : undefined,
    )
  : new ChatSession({ kind: 'local', name: 'zsh · 기본 셸' }, '/Users/me/work/app', program);
session.open();
window.__chatFind = () => session.view.set({ find: true });
createRoot(document.getElementById('root')!).render(
  <div style={{ width: 900, height: 640, display: 'flex' }}>
    <ChatCell
      session={session}
      tab={{
        again: () => window.__chat.calls.push({ command: 'again', args: {} }),
        anew: () => window.__chat.calls.push({ command: 'anew', args: {} }),
      }}
    />
  </div>,
);
