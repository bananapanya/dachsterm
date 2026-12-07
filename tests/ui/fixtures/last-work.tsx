// Isolated UI fixture. This is not part of the production entry point.
import { createRoot } from 'react-dom/client';
import { offerLastWork, type LastWorkOffer } from '../../../src/app/lastWorkOffer';
import { Welcome } from '../../../src/app/Welcome';
import { blankProfile } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

export type LastWorkFixture = Omit<LastWorkOffer, 'open' | 'dismiss'> & { openable: boolean };

declare global {
  interface Window {
    __lastWork: LastWorkFixture;
    /** What the card asked for, in order. */
    __lastWorkCalls: string[];
  }
}

applyTheme(getCurrentTheme());
window.__lastWorkCalls = [];
const { openable, ...offer } = window.__lastWork;
offerLastWork({
  ...offer,
  ...(openable ? { open: () => window.__lastWorkCalls.push('open') } : {}),
  dismiss: () => {
    window.__lastWorkCalls.push('dismiss');
    offerLastWork(null);
  },
});
createRoot(document.getElementById('root')!).render(
  <Welcome
    newConnection={() => {}}
    openLocal={() => {}}
    profiles={[
      { ...blankProfile(), id: 'old', name: '예전 서버', host: 'old.test', lastConnected: 1 },
      { ...blankProfile(), id: 'new', name: '최근 서버', host: 'new.test', lastConnected: 2 },
      { ...blankProfile(), id: 'never', name: '새 서버', host: 'never.test' },
    ]}
    connect={(p) => window.__lastWorkCalls.push(p.id)}
  />,
);
