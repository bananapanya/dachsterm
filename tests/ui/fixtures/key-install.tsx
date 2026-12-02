// Isolated UI fixture. This is not part of the production entry point or an SSH test.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { KeyInstallReport } from '../../../src/features/keyInstall/keyInstall';
import type { Handoff, HandoffOf, HandoffPort } from '../../../src/lib/handoff';
import type { Profile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

interface KeyInstallFixture {
  calls: { command: string; args: Record<string, unknown> }[];
  sent: Handoff[];
  refreshes: number;
  /** Sends one connection event to the running install. */
  emit(event: unknown): void;
  finish(report: KeyInstallReport): void;
  fail(message: string): void;
}
declare global {
  interface Window {
    __keyInstall: KeyInstallFixture;
  }
}

const query = new URLSearchParams(location.search);
const keyPath = '/Users/me/.ssh/id_new';
const callbacks = new Map<number, (message: unknown) => void>();
let nextCallback = 1;
let channel = 0;
let sent = 0;
let pending: { resolve(report: KeyInstallReport): void; reject(message: string): void } | null =
  null;
const state: KeyInstallFixture = {
  calls: [],
  sent: [],
  refreshes: 0,
  // Tauri orders channel messages by an index, so each one needs the next number.
  emit: (event) => callbacks.get(channel)?.({ message: event, index: sent++ }),
  finish: (report) => pending?.resolve(report),
  fail: (message) => pending?.reject(message),
};
window.__keyInstall = state;

Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    transformCallback: (callback: (message: unknown) => void) => {
      const id = nextCallback++;
      callbacks.set(id, callback);
      return id;
    },
    invoke: async (command: string, args: Record<string, unknown>) => {
      const { onEvent, ...plain } = args;
      state.calls.push({ command, args: plain });
      if (command === 'ssh_key_defaults') return { folder: '/Users/me/.ssh', comment: 'me@pc' };
      if (command === 'ssh_key_generate')
        return {
          path: keyPath,
          publicKey: 'ssh-ed25519 AAAAC3Nza me@pc',
          fingerprint: 'SHA256:abc',
        };
      if (command === 'ssh_key_info')
        return {
          path: keyPath,
          name: 'id_new',
          algorithm: 'ssh-ed25519',
          fingerprint: 'SHA256:abc',
          comment: 'me@pc',
          encrypted: query.has('encrypted'),
        };
      if (command === 'ssh_key_install') {
        channel = (onEvent as { id: number }).id;
        sent = 0;
        return new Promise((resolve, reject) => {
          pending = { resolve, reject };
        });
      }
      if (command === 'disconnect') {
        pending?.reject('SSH 키 등록을 취소했습니다.');
        return null;
      }
      if (['trust_host', 'auth_reply', 'save_session'].includes(command)) return null;
      throw `unexpected ${command}`;
    },
  },
});
applyTheme(getCurrentTheme());

// Loaded after the bridge above: `lib/ipc` decides whether it is on the desktop at import time.
const { default: SshKeyDialog } = await import('../../../src/components/SshKeyDialog');
const { default: KeyInstallDialog } =
  await import('../../../src/features/keyInstall/KeyInstallDialog');
const { HandoffContext } = await import('../../../src/lib/handoff');
const { blankProfile } = await import('../../../src/lib/ipc');

const jump: Profile = { ...blankProfile(), id: 'jump', name: '경유 서버', host: 'jump.example' };
const profiles: Profile[] = [
  {
    ...blankProfile(),
    id: 'web',
    name: '웹 서버',
    host: 'web.example',
    port: 2222,
    username: 'deploy',
    jumpIds: ['jump'],
    hasSecret: true,
  },
  jump,
  { ...blankProfile(), id: 'files', name: '파일 서버', protocol: 'ftp', host: 'ftp.example' },
];

function Harness() {
  const [panel, setPanel] = useState<'key' | HandoffOf<'installKey'> | null>('key');
  const port: HandoffPort = {
    send: (handoff) => {
      state.sent.push(handoff);
      if (handoff.kind === 'installKey') setPanel(handoff);
    },
    can: (kind) => kind === 'installKey',
  };
  return (
    <HandoffContext value={port}>
      {panel === 'key' && (
        <SshKeyDialog
          close={() => setPanel(null)}
          // As the session form opens it: the key goes into that form instead.
          created={query.has('form') ? () => {} : undefined}
        />
      )}
      {panel && panel !== 'key' && (
        <KeyInstallDialog
          keyPath={panel.keyPath}
          profileId={panel.profileId}
          profiles={profiles}
          saved={async () => {
            state.refreshes += 1;
          }}
          close={() => setPanel(null)}
        />
      )}
    </HandoffContext>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
