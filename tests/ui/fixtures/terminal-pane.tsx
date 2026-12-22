// Isolated UI fixture. This is not part of the production entry point or an SSH test.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PaneAttention } from '../../../src/features/terminal/PaneAttention';
import { TerminalPane } from '../../../src/features/terminal/TerminalPane';
import { TerminalSession } from '../../../src/features/terminal/session';
import { TerminalSettings } from '../../../src/features/terminal/TerminalSettings';
import { applyHighlightLibrary } from '../../../src/features/terminal/highlightStore';
import type { HighlightRule } from '../../../src/features/terminal/highlightRules';
import type { Profile } from '../../../src/lib/ipc';
import { HandoffContext, type Handoff } from '../../../src/lib/handoff';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme, selectTheme } from '../../../src/themes/store';
import { useTheme } from '../../../src/themes/useTheme';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __terminalPane: {
      session: TerminalSession;
      sent: string[];
      setActive: (active: boolean) => void;
      /** Rules as if the backend returned them, since this page has none. */
      highlight: (items: HighlightRule[]) => void;
      /** Applies a theme by ID, as the app does when the user picks one. */
      applyTheme: (id: string) => void;
      /** What the pane handed on, when the page runs with `?handoff` and so has a receiver. */
      handoffs: Handoff[];
    };
  }
}

const profile: Profile = {
  id: 'fixture',
  name: '테스트 터미널',
  host: 'example.invalid',
  port: 22,
  username: 'tester',
  auth: 'password',
  protocol: 'ssh',
  tlsCaPath: '',
  encoding: 'utf-8',
  keyPath: '',
  groupId: null,
  favorite: false,
  timeout: 10,
  keepalive: 30,
  lastConnected: null,
  hasSecret: false,
};

const initial = getCurrentTheme();
applyTheme(initial);
const session = new TerminalSession(profile, initial, () => {});
const sent: string[] = [];
session.terminal.onData((data) => sent.push(data));

function Fixture() {
  const [active, setActive] = useState(true);
  const [settings, setSettings] = useState(false);
  // The pane gets the theme from the store as it does in the app, so a pick reaches it the same way.
  const theme = useTheme();
  useEffect(() => {
    window.__terminalPane = {
      session,
      sent,
      setActive,
      highlight: (items) => applyHighlightLibrary({ revision: 1, items }),
      applyTheme: (id) => void selectTheme(id),
      handoffs,
    };
  }, []);
  return (
    <>
      <input aria-label="터미널 밖 입력" />
      {/* The app opens these settings from its settings dialog. */}
      <button onClick={() => setSettings(true)}>터미널 설정</button>
      {settings && <TerminalSettings close={() => setSettings(false)} />}
      <div style={{ height: 560, display: 'flex', flexDirection: 'column' }}>
        <TerminalPane session={session} active={active} theme={theme} reconnect={() => {}}>
          {/* The app adds the outline the same way, in SessionTerminal. */}
          <PaneAttention session={session} />
        </TerminalPane>
      </div>
    </>
  );
}

const handoffs: Handoff[] = [];
createRoot(document.getElementById('root')!).render(
  new URLSearchParams(location.search).has('handoff') ? (
    <HandoffContext value={{ send: (handoff) => handoffs.push(handoff), can: () => true }}>
      <Fixture />
    </HandoffContext>
  ) : (
    <Fixture />
  ),
);
