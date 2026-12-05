// Isolated UI fixture. This is not part of the production entry point or a native test.
import { createRoot } from 'react-dom/client';
import { SessionTab } from '../../../src/app/SessionTab';
import { PaneAttention } from '../../../src/features/terminal/PaneAttention';
import { TerminalPane } from '../../../src/features/terminal/TerminalPane';
import { TerminalSession } from '../../../src/features/terminal/session';
import { localTransport } from '../../../src/features/terminal/transport';
import type { Profile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';
import '../../../src/app/workspaceGrid.css';

declare global {
  interface Window {
    __localAgent: { session: TerminalSession };
  }
}

const profile: Profile = {
  id: '',
  name: 'Windows PowerShell',
  host: '',
  port: 0,
  username: '',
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

const theme = getCurrentTheme();
applyTheme(theme);
const session = new TerminalSession(
  profile,
  theme,
  () => {},
  localTransport({ id: 'powershell', name: 'Windows PowerShell', kind: 'shell', follow: 'launch' }),
);
window.__localAgent = { session };

createRoot(document.getElementById('root')!).render(
  <>
    {/* Another tab is open, so this tab's name carries the state. */}
    <div role="tablist" className="session-tabs">
      <SessionTab session={session} active={false} select={() => {}} close={() => {}} />
    </div>
    <div style={{ height: 520, display: 'flex', flexDirection: 'column' }}>
      <TerminalPane session={session} active theme={theme} reconnect={() => {}}>
        <PaneAttention session={session} />
      </TerminalPane>
    </div>
  </>,
);
