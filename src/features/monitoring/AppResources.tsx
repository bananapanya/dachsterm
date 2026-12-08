import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Sparkline } from '../../components/Sparkline';
import { tr } from '../../lib/i18n';
import type { TerminalSession } from '../terminal/session';
import { ResourceDetails, percentTop } from './ResourceDetails';
import { appResources, formatBytes, formatCpu, formatRate } from './resourceUsage';
import './resourceUsage.css';

/** The status bar's trends show the last half minute. */
const BAR_POINTS = 15;

/**
 * The app's own CPU, memory, GPU and connection traffic, in the main window's status bar. Opening
 * it shows their trends and what each part of the app and each tab of every window uses.
 */
export function AppResources() {
  const { report, error, history } = useSyncExternalStore(
    appResources.subscribe,
    appResources.snapshot,
  );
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
  const cpu = history.total.cpu.slice(-BAR_POINTS);
  const summary = tr('monitoring.appResources.summaryTitle', {
    cpu: formatCpu(total.cpu),
    memory: formatBytes(total.memory),
    gpu: formatCpu(total.gpu),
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
      {open && <ResourceDetails report={report} history={history} error={error} />}
      <button
        type="button"
        className="app-resources-bar"
        onClick={(e) => {
          // WebKit gives a pressed button no focus, and Escape is heard from it.
          e.currentTarget.focus();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        title={summary}
        aria-label={summary}
      >
        <span className="rm-chip">
          <small>{tr('monitoring.appResources.appShort')} CPU</small>
          <b>{formatCpu(total.cpu)}</b>
          <Sparkline values={cpu} color={0} max={percentTop(cpu)} className="rm-bar-spark" />
        </span>
        <span className="rm-chip">
          <small>{tr('monitoring.appResources.memoryShort')}</small>
          <b>{formatBytes(total.memory)}</b>
        </span>
        {total.gpu !== null && (
          <span className="rm-chip">
            <small>GPU</small>
            <b>{formatCpu(total.gpu)}</b>
          </span>
        )}
        {counted && (
          <span className="rm-chip">
            <b className="rm-down">↓{formatRate(network.receivedRate)}</b>
            <b className="rm-up">↑{formatRate(network.sentRate)}</b>
          </span>
        )}
      </button>
    </div>
  );
}

/**
 * What the focused tab itself uses: a local shell's CPU, memory and GPU, or a connection's
 * traffic, with the recent trend. Shown only for a tab the app measures.
 */
export function TabResources({ session }: { session: TerminalSession }) {
  const { report, history } = useSyncExternalStore(appResources.subscribe, appResources.snapshot);
  const tab = report?.tabs.find((t) => t.id === session.connectionId);
  const trend = history.tabs[session.connectionId];
  if (tab?.usage) {
    const { usage } = tab;
    const cpu = trend?.cpu.slice(-BAR_POINTS) ?? [];
    return (
      <span
        className="status-tab-resources"
        title={tr('monitoring.appResources.tabShellTitle', { count: usage.processes })}
        data-cpu={usage.cpu ?? ''}
        data-memory={usage.memory}
      >
        <small>CPU</small>
        <b>{formatCpu(usage.cpu)}</b>
        <Sparkline values={cpu} color={0} max={percentTop(cpu)} className="rm-bar-spark" />
        <small>{tr('monitoring.appResources.memoryShort')}</small>
        <b>{formatBytes(usage.memory)}</b>
        {(usage.gpu ?? 0) >= 0.1 && (
          <>
            <small>GPU</small>
            <b>{formatCpu(usage.gpu)}</b>
          </>
        )}
      </span>
    );
  }
  if (tab?.network) {
    const received = trend?.received.slice(-BAR_POINTS) ?? [];
    return (
      <span
        className="status-tab-resources"
        title={tr('monitoring.appResources.tabNetworkTitle', {
          received: formatBytes(tab.network.received),
          sent: formatBytes(tab.network.sent),
        })}
      >
        <b className="rm-down">↓{formatRate(tab.network.receivedRate)}</b>
        <Sparkline values={received} color={3} className="rm-bar-spark" />
        <b className="rm-up">↑{formatRate(tab.network.sentRate)}</b>
      </span>
    );
  }
  return null;
}
