// Isolated UI fixture. This is not part of the production entry point.
// A chat tab moved to a window of its own (AC.4), with what the main window handed over.
import { createRoot } from 'react-dom/client';
import type { ChatHandover } from '../../../src/features/chat/chatPlace';
import type { ChatEvent } from '../../../src/features/chat/chatState';
import type { Profile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __chatWindow: { command: string; args: Record<string, unknown> }[];
    __chatWindowEmit: (events: ChatEvent[]) => void;
    __chatWindowTold: Record<string, unknown>[];
  }
}
const id = '6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c';
const broken = new URLSearchParams(location.search).has('broken');
let handover: ChatHandover | null = null;

window.__chatWindow = [];
window.__chatWindowTold = [];
const callbacks = new Map<number, (message: unknown) => void>();
let nextCallback = 1;
let channel = 0;
let sent = 0;
window.__chatWindowEmit = (events) => {
  for (const event of events) callbacks.get(channel)?.({ message: event, index: sent++ });
};
Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    metadata: {
      currentWindow: { label: `chat-${id}` },
      currentWebview: { label: `chat-${id}`, windowLabel: `chat-${id}` },
    },
    transformCallback: (callback: (message: unknown) => void) => {
      const next = nextCallback++;
      callbacks.set(next, callback);
      return next;
    },
    invoke: async (command: string, args: Record<string, unknown>) => {
      // What this window tells the main one, kept to check that the main window hears of it.
      if (command === 'plugin:event|emit_to') window.__chatWindowTold.push(args);
      if (command.startsWith('plugin:')) return null;
      const { onEvent, ...plain } = args;
      window.__chatWindow.push({ command, args: plain });
      if (command === 'chat_detached_info') return broken ? { id } : handover;
      if (command === 'chat_attach') {
        channel = (onEvent as { id: number }).id;
        sent = 0;
      }
      return null;
    },
  },
});

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { initialChat } = await import('../../../src/features/chat/chatState');
handover = {
  id,
  place: {
    kind: 'ssh',
    profile: {
      id: 'p1',
      name: 'web01',
      host: 'web01.example',
      port: 22,
      username: 'me',
    } as Profile,
  },
  folder: '/srv/app',
  program: 'claude',
  startWith: { mode: '', model: '', effort: '' },
  state: {
    ...initialChat,
    phase: 'working',
    session: '0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a',
    items: [{ kind: 'user', id: 1, text: '로그를 정리해 줘', files: [], pictures: [], after: '' }],
    next: 2,
  },
  connection: 'c1',
  trusted: [],
};

const { DetachedChatWindow } = await import('../../../src/app/DetachedChatWindow');
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(<DetachedChatWindow id={id} />);
