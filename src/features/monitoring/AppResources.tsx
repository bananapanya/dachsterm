import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '../../components/Icon';
import { tr, type MessageKey } from '../../lib/i18n';
import type { TerminalSession } from '../terminal/session';
import {
  appResources,
  formatBytes,
  formatCpu,
  formatRate,
  sortTabs,
  type AppResourceReport,
  type Share,
  type TabUsage,
} from './resourceUsage';
import './resourceUsage.css';

const partLabels: [keyof AppResourceReport['parts'], MessageKey][] = [
  ['app', 'monitoring.appResources.partApp'],
  ['webview', 'monitoring.appResources.partWebview'],
  ['shells', 'monitoring.appResources.partShells'],
  ['other', 'monitoring.appResources.partOther'],
];

function kindLabel(kind: string) {
  switch (kind) {
    case 'local':
      return tr('monitoring.appResources.kindLocal');
    case 'serial':
      return tr('monitoring.appResources.kindSerial');
    default:
      return kind.toUpperCase();
  }
}

function ShareCells({ share }: { share: Share | null }) {
  return (
    <>
      <td>{share ? formatCpu(share.cpu) : '—'}</td>
      <td>{share ? formatBytes(share.memory) : '—'}</td>
    </>
  );
}

function TabRow({ tab }: { tab: TabUsage }) {
  return (
    <tr>
      <th scope="row" title={tab.name}>
        {tab.name}
      </th>
      <td>{kindLabel(tab.kind)}</td>
      <ShareCells share={tab.usage} />
      <td>{tab.network ? formatRate(tab.network.receivedRate) : '—'}</td>
      <td>{tab.network ? formatRate(tab.network.sentRate) : '—'}</td>
    </tr>
  );
}

/**
 * The app's own CPU, memory and connection traffic, in the main window's status bar. Opening it
 * shows what each part of the app and each tab of every window uses.
 */
export function AppResources() {
  const { report, error } = useSyncExternalStore(appResources.subscribe, appResources.snapshot);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  // Outside the desktop app there is nothing to read, and a failure before any reading has
  // nothing to show beside it.
  if (!report) return null;
  const { total, network } = report;
  const counted = report.tabs.some((t) => t.network);
  const summary = tr('monitoring.appResources.summaryTitle', {
    cpu: formatCpu(total.cpu),
    memory: formatBytes(total.memory),
    received: formatRate(network.receivedRate),
    sent: formatRate(network.sentRate),
  });
  return (
    <div
      className="app-resources"
      ref={root}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      {open && (
        <section
          className="app-resources-details"
          aria-label={tr('monitoring.appResources.details')}
        >
          <div className="app-resources-heading">
            <strong>{tr('monitoring.appResources.title')}</strong>
            <small>{tr('monitoring.appResources.scope')}</small>
          </div>
          {error && (
            <p role="alert" className="inline-error">
              {error}
            </p>
          )}
          <table className="app-resources-table">
            <thead>
              <tr>
                <th scope="col">{tr('monitoring.appResources.part')}</th>
                <th scope="col">CPU</th>
                <th scope="col">{tr('monitoring.appResources.memory')}</th>
                <th scope="col">{tr('monitoring.appResources.processes')}</th>
              </tr>
            </thead>
            <tbody>
              {partLabels.map(([part, label]) => (
                <tr key={part}>
                  <th scope="row">{tr(label)}</th>
                  <ShareCells share={report.parts[part]} />
                  <td>{report.parts[part].processes}</td>
                </tr>
              ))}
              <tr className="app-resources-total">
                <th scope="row">{tr('monitoring.appResources.total')}</th>
                <ShareCells share={total} />
                <td>{total.processes}</td>
              </tr>
            </tbody>
          </table>
          <p className="app-resources-network">
            {tr('monitoring.appResources.network', {
              received: formatRate(network.receivedRate),
              sent: formatRate(network.sentRate),
              receivedTotal: formatBytes(network.received),
              sentTotal: formatBytes(network.sent),
            })}
            <small>{tr('monitoring.appResources.networkScope')}</small>
          </p>
          {report.tabs.length > 0 && (
            <table className="app-resources-table">
              <thead>
                <tr>
                  <th scope="col">{tr('monitoring.appResources.tab')}</th>
                  <th scope="col">{tr('monitoring.appResources.kind')}</th>
                  <th scope="col">CPU</th>
                  <th scope="col">{tr('monitoring.appResources.memory')}</th>
                  <th scope="col">↓</th>
                  <th scope="col">↑</th>
                </tr>
              </thead>
              <tbody>
                {sortTabs(report.tabs).map((tab) => (
                  <TabRow key={tab.id} tab={tab} />
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      <button
        type="button"
        className="app-resources-bar"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={summary}
        aria-label={summary}
      >
        <Icon name="gear" size={12} />
        <b>{formatCpu(total.cpu)}</b>·<b>{formatBytes(total.memory)}</b>
        {counted && (
          <span>
            ↓{formatRate(network.receivedRate)} ↑{formatRate(network.sentRate)}
          </span>
        )}
      </button>
    </div>
  );
}

/**
 * What the focused tab itself uses: a local shell's CPU and memory, or a connection's traffic.
 * Shown only for a tab the app measures.
 */
export function TabResources({ session }: { session: TerminalSession }) {
  const { report } = useSyncExternalStore(appResources.subscribe, appResources.snapshot);
  const tab = report?.tabs.find((t) => t.id === session.connectionId);
  if (tab?.usage) {
    const text = tr('monitoring.appResources.tabShell', {
      cpu: formatCpu(tab.usage.cpu),
      memory: formatBytes(tab.usage.memory),
    });
    return (
      <span
        className="status-tab-resources"
        title={tr('monitoring.appResources.tabShellTitle', { count: tab.usage.processes })}
      >
        {text}
      </span>
    );
  }
  if (tab?.network) {
    return (
      <span
        className="status-tab-resources"
        title={tr('monitoring.appResources.tabNetworkTitle', {
          received: formatBytes(tab.network.received),
          sent: formatBytes(tab.network.sent),
        })}
      >
        ↓{formatRate(tab.network.receivedRate)} ↑{formatRate(tab.network.sentRate)}
      </span>
    );
  }
  return null;
}
