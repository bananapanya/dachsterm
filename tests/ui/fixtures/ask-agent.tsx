// Isolated UI fixture. This is not part of the production entry point.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ChatSession as Session } from '../../../src/features/chat/chatSession';
import type { HandoffOf } from '../../../src/lib/handoff';
import type { Profile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __ask: {
      calls: { command: string; args: Record<string, unknown> }[];
      /** Hands a draft to the chats as the app's router does. */
      send: (handoff: HandoffOf<'askAgent'>) => void;
      /** What the receiver refused, as the router would show it. */
      errors: string[];
      /** Chats brought forward, by their number on the page. */
      shown: number[];
      /** Set once `send` reaches the page's receiver. */
      ready: boolean;
    };
  }
}

window.__ask = { calls: [], send: () => {}, errors: [], shown: [], ready: false };
Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
    transformCallback: () => 0,
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command.startsWith('plugin:event|')) return 0;
      // A channel cannot be compared, and only the plain arguments matter here.
      const plain = Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'onEvent'));
      window.__ask.calls.push({ command, args: plain });
      // A chat in this folder fails to start, as one whose agent is missing does.
      if (command === 'chat_start_local' && plain.folder === '/ended') throw 'claude 없음';
      return null;
    },
  },
});

// Loaded after the stub, since `desktop` is read when the IPC module loads.
const { ChatSession } = await import('../../../src/features/chat/chatSession');
const { ChatPane } = await import('../../../src/features/chat/ChatPane');
const { useAskAgent } = await import('../../../src/app/useAskAgent');
const { errorText } = await import('../../../src/lib/ipc');
applyTheme(getCurrentTheme());

const web = {
  id: 'web',
  name: 'web01',
  host: 'web01.example',
  port: 22,
  username: 'me',
} as Profile;
const db = { ...web, id: 'db', name: 'db01', host: 'db01.example' };
type Chat = { id: string; session: Session };
const chat = (session: Session): Chat => {
  session.open();
  return { id: crypto.randomUUID(), session };
};
// `?open` starts with chats: one here on this PC, one that ended here, one on another server.
const initial = new URLSearchParams(location.search).has('open')
  ? [
      chat(new ChatSession({ kind: 'local', name: 'zsh' }, '/Users/me/work')),
      chat(new ChatSession({ kind: 'local', name: 'zsh' }, '/ended')),
      chat(new ChatSession({ kind: 'ssh', profile: db }, '/srv')),
    ]
  : [];

function Harness() {
  const [chats, setChats] = useState<Chat[]>(initial);
  const asker = useAskAgent({
    chats,
    profiles: [web, db],
    program: 'claude',
    open: ({ profile, folder, program }) => {
      const place = profile
        ? { kind: 'ssh' as const, profile }
        : { kind: 'local' as const, name: '' };
      const made = chat(new ChatSession(place, folder, program));
      setChats((old) => [...old, made]);
      return made.session;
    },
    show: (shown) => window.__ask.shown.push(chats.indexOf(shown) + 1),
  });
  useEffect(() => {
    window.__ask.send = (handoff) => {
      try {
        asker.ask(handoff);
      } catch (e) {
        window.__ask.errors.push(errorText(e));
      }
    };
    window.__ask.ready = true;
  });
  return (
    <>
      {chats.map((c, i) => (
        <section
          key={c.id}
          aria-label={`채팅 ${i + 1}`}
          style={{ width: 900, height: 360, display: 'flex' }}
        >
          <ChatPane session={c.session} tab={{ again: () => {}, anew: () => {} }} />
        </section>
      ))}
      {asker.dialog}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
