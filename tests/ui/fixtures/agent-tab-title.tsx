// Isolated UI fixture for a terminal tab an agent was started in: its name, badges and tooltip in
// a tab bar as wide as `?width=` pixels. The session is a stand-in with no terminal or backend.
import type { Terminal } from '@xterm/xterm';
import { createRoot } from 'react-dom/client';
import { noteAgentFolder } from '../../../src/app/agentTabFolder';
import { SessionTab } from '../../../src/app/SessionTab';
import { AgentSignQueue } from '../../../src/features/terminal/agentSign';
import { ProgramStatus } from '../../../src/features/terminal/programStatus';
import type { TerminalSession } from '../../../src/features/terminal/session';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';
import '../../../src/app/workspaceGrid.css';

applyTheme(getCurrentTheme());

const params = new URLSearchParams(location.search);
const profile = { name: 'zsh · 기본 셸' };
const programStatus = new ProgramStatus();
const state = { status: 'connected' };
const session = {
  // A kind without a session log or Git status, so nothing is asked of a backend.
  kind: 'ftp',
  tabId: 't1',
  connectionId: 'c1',
  profile,
  programStatus,
  agentSign: new AgentSignQueue({
    terminal: { textarea: null } as unknown as Terminal,
    profile,
    tabId: 't1',
    connectionId: 'c1',
    notice: () => {},
  }),
  subscribe: () => () => {},
  snapshot: () => state,
} as unknown as TerminalSession;
noteAgentFolder(session, {
  folder: '/Users/me/Work/workspace-mobile',
  launch: { folder: '', command: 'claude' },
});
programStatus.report('state=working');
programStatus.subagents.signal({ action: 'start', id: 'a', type: 'Explore' });
programStatus.subagents.signal({ action: 'start', id: 'b', type: 'Explore' });

createRoot(document.getElementById('root')!).render(
  <div
    className="tab-strip"
    role="tablist"
    style={{ position: 'static', width: Number(params.get('width') ?? 600), height: 30 }}
  >
    <SessionTab session={session} active select={() => {}} close={() => {}} />
  </div>,
);
