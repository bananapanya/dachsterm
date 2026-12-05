// Isolated UI fixture. This is not part of the production entry point or an SSH test.
import { createRoot } from 'react-dom/client';
import { showActivity } from '../../../src/app/ActivityList';
import { StatusBar } from '../../../src/app/StatusBar';
import { limitActivity } from '../../../src/app/useLimitActivity';
import { limitEvents, type LimitMemory } from '../../../src/features/agentMonitor/limitAlerts';
import { activityLog, type NewActivity } from '../../../src/lib/activity';
import { HandoffContext, type Handoff, type HandoffPort } from '../../../src/lib/handoff';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

declare global {
  interface Window {
    __report: (entry: NewActivity, read: boolean) => void;
    __showActivity: () => void;
    __handoffs: Handoff[];
    /** Feeds Claude Code's five-hour readings, `[percent, resets at, now]`, to the limit alerts. */
    __limit: (readings: [number | null, number, number][]) => void;
  }
}

applyTheme(getCurrentTheme());
window.__handoffs = [];
window.__report = (entry, read) => activityLog.add(entry, read);
window.__showActivity = showActivity;
let limits: LimitMemory = new Map();
window.__limit = (readings) => {
  for (const [percent, resetsAt, now] of readings) {
    const window = percent === null ? null : { usedPercentage: percent, resetsAt };
    const next = limitEvents(limits, { program: 'claude', machine: '' }, window, now);
    limits = next.memory;
    next.events.forEach((event) => activityLog.add(limitActivity(event), false, now));
  }
};

const router: HandoffPort = {
  send: (handoff) => window.__handoffs.push(handoff),
  can: () => true,
};

createRoot(document.getElementById('root')!).render(
  <HandoffContext value={router}>
    <main style={{ flex: 1 }}>
      <button type="button">작업 영역</button>
    </main>
    <StatusBar agents={{ rows: [], activate: () => {} }} />
  </HandoffContext>,
);
