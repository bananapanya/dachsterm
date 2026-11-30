// Isolated UI fixture. This is not part of the production entry point or an SSH test.
import { createRoot } from 'react-dom/client';
import { showActivity } from '../../../src/app/ActivityList';
import { StatusBar } from '../../../src/app/StatusBar';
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
  }
}

applyTheme(getCurrentTheme());
window.__handoffs = [];
window.__report = (entry, read) => activityLog.add(entry, read);
window.__showActivity = showActivity;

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
