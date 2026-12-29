// Isolated UI fixture. This is not part of the production entry point or an SSH test.
// The session tree with the dialog that asks for a secret no session has saved, as App opens it.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthDialog } from '../../../src/app/AuthDialog';
import { opensAsChat } from '../../../src/features/chat/chatDefaults';
import { ConnectionTree, type TreeActions } from '../../../src/app/ConnectionTree';
import { HandoffContext, type Handoff } from '../../../src/lib/handoff';
import { blankProfile, type Profile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

interface ConnectionEnterFixture {
  /** Each connection the dialog started, with whether a secret was typed. */
  connects: { typed: boolean }[];
  /** What the tree handed on, when the page runs with `?handoff` and so has a receiver. */
  handoffs: Handoff[];
  /** The sessions opened as chats, by ID. */
  chats: string[];
  /** This computer's shells opened, by ID. */
  shells: string[];
}
declare global {
  interface Window {
    __connectionEnter: ConnectionEnterFixture;
  }
}

const state: ConnectionEnterFixture = { connects: [], handoffs: [], chats: [], shells: [] };
window.__connectionEnter = state;
const profile: Profile = {
  ...blankProfile(),
  id: 'enter',
  name: '키 세션',
  host: '127.0.0.1',
  username: 'probe',
  auth: 'key',
  keyPath: '/keys/id_locked',
};
/** A session set to open as a chat whatever the app-wide setting (AC.6). */
const chatty: Profile = {
  ...profile,
  id: 'chatty',
  name: '채팅 세션',
  auth: 'password',
  openAs: 'chat',
};
const ignore = () => {};

function Fixture() {
  const [asking, setAsking] = useState<Profile | null>(null);
  const actions: TreeActions = {
    connect: setAsking,
    agents: { ask: ignore, favorites: { start: () => null, edit: ignore, add: ignore } },
    chats: {
      ask: (p) => state.chats.push(p.id),
      opens: (p) => opensAsChat(p),
      at: () => null,
      recent: [],
    },
    edit: ignore,
    toggleFavorite: ignore,
    duplicate: ignore,
    remove: ignore,
    newConnection: ignore,
    newGroup: ignore,
    editGroup: ignore,
    openLocal: (target) => state.shells.push(target.id),
    pickLocal: ignore,
    refreshLocal: ignore,
  };
  return (
    <>
      <ConnectionTree
        profiles={[profile, chatty]}
        groups={[]}
        query=""
        local={{
          targets: [{ id: 'zsh', name: 'zsh', kind: 'shell', follow: 'launch' }],
          warning: null,
        }}
        localLoading={false}
        folded={new Set()}
        toggle={ignore}
        actions={actions}
      />
      {asking && (
        <AuthDialog
          profile={asking}
          connect={(value) => state.connects.push({ typed: value !== '' })}
          close={() => setAsking(null)}
        />
      )}
    </>
  );
}

applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  new URLSearchParams(location.search).has('handoff') ? (
    <HandoffContext value={{ send: (handoff) => state.handoffs.push(handoff), can: () => true }}>
      <Fixture />
    </HandoffContext>
  ) : (
    <Fixture />
  ),
);
