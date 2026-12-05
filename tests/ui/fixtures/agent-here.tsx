// Isolated UI fixture. This is not part of the production entry point or an SSH test.
import { createRoot } from 'react-dom/client';
import {
  AgentHereDialog,
  type AgentHereResult,
} from '../../../src/features/agents/AgentHereDialog';
import type { AgentCommand } from '../../../src/features/agents/agentHere';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';

declare global {
  interface Window {
    __agent: AgentCommand;
    __remote: boolean;
    __folder: string | undefined;
    __favorite: Parameters<typeof AgentHereDialog>[0]['favorite'];
    __channelBlocked: string | undefined;
    /** What `start` answers: a reason keeps the dialog open. */
    __fail: string | null;
    __started: AgentHereResult | null;
    __closed: boolean;
  }
}

applyTheme(getCurrentTheme());
window.__started = null;
window.__fail ??= null;
window.__closed = false;

createRoot(document.getElementById('root')!).render(
  <AgentHereDialog
    agent={window.__agent}
    sessionName="개발 서버"
    remote={window.__remote}
    folder={window.__folder}
    favorite={window.__favorite}
    channelBlocked={window.__channelBlocked}
    start={(result) => {
      window.__started = result;
      return window.__fail ?? undefined;
    }}
    close={() => (window.__closed = true)}
  />,
);
