// Isolated UI fixture. This is not part of the production entry point.
// The title bar's chat popover gathering the approvals two chats and a chat window wait on (AW.8).
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ChatEvent } from '../../../src/features/chat/chatState';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __approvals: {
      calls: { command: string; args: Record<string, unknown> }[];
      selected: string[];
    };
    /** Sends events to one of the chats as the backend would: 0 is the first, 1 the second. */
    __approvalsEmit: (chat: number, events: ChatEvent[]) => void;
    /** Delivers an app event, as another window's `emitTo` would. */
    __appEvent: (event: string, payload: unknown) => void;
  }
}
window.__approvals = { calls: [], selected: [] };

const callbacks = new Map<number, (message: unknown) => void>();
const listeners: { event: string; handler: number }[] = [];
let nextCallback = 1;
const channels: number[] = [];
const sent: number[] = [];
window.__approvalsEmit = (chat, events) => {
  // Tauri orders channel messages by an index, so each one needs the next number.
  for (const event of events)
    callbacks.get(channels[chat])?.({ message: event, index: sent[chat]++ });
};
window.__appEvent = (event, payload) => {
  for (const l of listeners.filter((l) => l.event === event))
    callbacks.get(l.handler)?.({ event, id: 0, payload });
};

Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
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
      if (command === 'plugin:event|listen') {
        listeners.push({ event: args.event as string, handler: args.handler as number });
        return listeners.length;
      }
      if (command === 'plugin:window|get_all_windows') return ['main', 'chat-w1'];
      if (command.startsWith('plugin:')) return null;
      const { onEvent, ...plain } = args;
      window.__approvals.calls.push({ command, args: plain });
      if (command === 'chat_start_local') {
        channels.push((onEvent as { id: number }).id);
        sent.push(0);
      }
      return null;
    },
  },
});

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { ChatSession } = await import('../../../src/features/chat/chatSession');
const { ChatLauncher } = await import('../../../src/app/ChatLauncher');
const { ChatCell } = await import('../../../src/app/ChatCell');
applyTheme(getCurrentTheme());

const first = new ChatSession({ kind: 'local', name: 'zsh' }, '/Users/me/work/app', 'claude');
const second = new ChatSession({ kind: 'local', name: 'zsh' }, '/Users/me/work/site', 'codex');
first.open();
second.open();
const chats = [
  { id: 'a', session: first },
  { id: 'b', session: second },
];

function Fixture() {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ display: 'flex', gap: 16 }}>
      <div style={{ width: 560, height: 640, display: 'flex' }}>
        <ChatCell session={first} tab={{ again: () => {}, anew: () => {} }} />
      </div>
      <div className="tools">
        <ChatLauncher
          open={open}
          setOpen={setOpen}
          target={{ reason: '따라갈 터미널 탭이 없습니다.' }}
          launch={{ mode: 'follow', fixed: null, recent: [], program: 'claude' }}
          setLaunch={() => {}}
          choices={[]}
          choose={() => {}}
          favorites={[]}
          describe={() => null}
          openNew={() => {}}
          openAt={() => {}}
          chats={chats}
          select={(id) => window.__approvals.selected.push(id)}
          past={[]}
        />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
