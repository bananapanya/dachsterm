import { ApiTabHeader } from '../../../src/app/ApiTabHeader';
import { SessionTab } from '../../../src/app/SessionTab';
import { tabKey, type TabRef } from '../../../src/app/workspaceLayout';
import type { ApiRequestLocation } from '../../../src/features/api/collections/model';
import { TerminalSession } from '../../../src/features/terminal/session';
import { blankProfile } from '../../../src/lib/ipc';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/features/api/api.css';

const terminal = new TerminalSession(
  { ...blankProfile(), name: 'Terminal' },
  getCurrentTheme(),
  () => {},
);
const root = '/work/Billing';
const entries: ApiRequestLocation[] = [
  { root, path: 'paid/invoice.req.json', name: 'Invoice', method: 'GET' },
  { root, path: 'Invoice', name: 'Invoice', method: 'Mock', documentKind: 'mock' },
  {
    root,
    path: 'paid',
    name: '실행기 · Confirm paid invoices and overdue shipments',
    method: null,
    documentKind: 'runner',
  },
  {
    root: '',
    path: '',
    name: 'Unsaved invoice',
    method: 'POST',
    initial: { name: '', method: 'POST', url: 'https://example.test/invoices?key=fixture' },
  },
];
export const tabs: TabRef[] = [
  { kind: 'session', tabId: terminal.tabId },
  ...entries.map((_, i): TabRef => ({ kind: 'api', id: String(i) })),
];
export function render(tab: TabRef, active: boolean, select: () => void, close: () => void) {
  if (tab.kind === 'session')
    return <SessionTab session={terminal} active={active} select={select} close={close} />;
  if (tab.kind !== 'api') return null;
  const entry = entries[Number(tab.id)];
  return (
    <ApiTabHeader
      entry={{ ...entry, dirty: !entry.path }}
      tabKey={tabKey(tab)}
      active={active}
      select={select}
      close={close}
    />
  );
}
