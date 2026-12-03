// Isolated UI fixture. This is not part of the production entry point and reads no machine.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AgentMonitorScreen } from '../../../src/features/agentMonitor/AgentMonitorScreen';
import type { Snapshot } from '../../../src/features/agentMonitor/types';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme, selectTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import { sampleSnapshot } from './agent-monitor-data';

declare global {
  interface Window {
    __setSnapshot: (snapshot: Snapshot | null) => void;
    __sampleSnapshot: (now: number) => Snapshot;
  }
}

const theme = new URLSearchParams(location.search).get('theme');
if (theme) selectTheme(theme);
applyTheme(getCurrentTheme());
window.__sampleSnapshot = sampleSnapshot;

function Fixture() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => sampleSnapshot(Date.now()));
  window.__setSnapshot = setSnapshot;
  return (
    <AgentMonitorScreen
      snapshot={snapshot}
      visible
      note={null}
      links={{
        // Only the SSH server's session, the last one, has a tab.
        tabOf: (machine) => (machine === 'ssh:c1' ? () => {} : null),
        terminalAt: () => null,
      }}
    />
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
