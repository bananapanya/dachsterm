import type { ReactNode } from 'react';
import { Sparkline } from '../../components/Sparkline';
import { tr, type MessageKey } from '../../lib/i18n';
import { HISTORY_POINTS, peak, type ResourceHistory, type Trend } from './resourceHistory';
import {
  POLL_MS,
  formatBytes,
  formatCpu,
  formatRate,
  sortTabs,
  type AppResourceReport,
  type Share,
  type TabUsage,
} from './resourceUsage';

type Color = 0 | 1 | 2 | 3;
const parts: [keyof AppResourceReport['parts'], MessageKey, Color][] = [
  ['app', 'monitoring.appResources.partApp', 0],
  ['webview', 'monitoring.appResources.partWebview', 1],
  ['shells', 'monitoring.appResources.partShells', 2],
  ['other', 'monitoring.appResources.partOther', 3],
];

/** A percent trend's top: small loads stay small instead of filling the chart. */
export const percentTop = (values: readonly (number | null)[]) =>
  Math.max(5, (peak(values) ?? 0) * 1.15);

/** Memory moves within a band, so its chart spans the band and a little around it. */
function MemoryChart({ values }: { values: readonly (number | null)[] }) {
  const known = values.filter((v): v is number => v !== null);
  const low = known.length ? Math.min(...known) : 0;
  const high = peak(values) ?? 1;
  return <Sparkline values={values} color={1} min={low * 0.85} max={high * 1.05} />;
}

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

function Card({
  label,
  value,
  note,
  children,
}: {
  label: string;
  value: ReactNode;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="rm-card">
      <div className="rm-card-head">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      <div className="rm-card-chart">{children}</div>
      <small>{note ?? ' '}</small>
    </div>
  );
}

/** Received and sent drawn over each other on one scale. */
function TrafficChart({ trend }: { trend: Trend }) {
  const top = Math.max(1024, (peak([...trend.received, ...trend.sent]) ?? 0) * 1.15);
  return (
    <div className="rm-overlay">
      <Sparkline values={trend.received} color={3} max={top} />
      <Sparkline values={trend.sent} color={0} max={top} />
    </div>
  );
}

function ShareCells({ share }: { share: Share }) {
  return (
    <>
      <td>{formatCpu(share.cpu)}</td>
      <td>{formatBytes(share.memory)}</td>
      <td>{formatCpu(share.gpu)}</td>
    </>
  );
}

function TabRow({ tab, trend }: { tab: TabUsage; trend: Trend | undefined }) {
  const { usage, network } = tab;
  return (
    <tr>
      <th scope="row" title={tab.name}>
        {tab.name}
      </th>
      <td className="rm-kind">{kindLabel(tab.kind)}</td>
      <td className="rm-trend">
        {trend && usage && <Sparkline values={trend.cpu} color={0} max={percentTop(trend.cpu)} />}
        {trend && !usage && network && <TrafficChart trend={trend} />}
      </td>
      <td>
        {usage ? formatCpu(usage.cpu) : network ? `↓${formatRate(network.receivedRate)}` : '—'}
      </td>
      <td>
        {usage ? formatBytes(usage.memory) : network ? `↑${formatRate(network.sentRate)}` : ''}
      </td>
    </tr>
  );
}

/** What the app uses, as the status bar's summary opens it: four trends, its parts and tabs. */
export function ResourceDetails({
  report,
  history,
  error,
}: {
  report: AppResourceReport;
  history: ResourceHistory;
  error: string;
}) {
  const { total, network } = report;
  const trend = history.total;
  const cpuPeak = peak(trend.cpu);
  const memoryPeak = peak(trend.memory);
  const minutes = Math.round((HISTORY_POINTS * POLL_MS) / 60000);
  const counted = report.tabs.some((t) => t.network);
  return (
    <section className="app-resources-details" aria-label={tr('monitoring.appResources.details')}>
      <div className="rm-head">
        <strong>{tr('monitoring.appResources.title')}</strong>
        <small>{tr('monitoring.appResources.window', { minutes })}</small>
      </div>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className="rm-cards">
        <Card
          label="CPU"
          value={formatCpu(total.cpu)}
          note={
            cpuPeak === null
              ? undefined
              : tr('monitoring.appResources.peak', { value: formatCpu(cpuPeak) })
          }
        >
          <Sparkline values={trend.cpu} color={0} max={percentTop(trend.cpu)} />
        </Card>
        <Card
          label={tr('monitoring.appResources.memory')}
          value={formatBytes(total.memory)}
          note={
            memoryPeak === null
              ? undefined
              : tr('monitoring.appResources.peak', { value: formatBytes(memoryPeak) })
          }
        >
          <MemoryChart values={trend.memory} />
        </Card>
        <Card
          label="GPU"
          value={formatCpu(total.gpu)}
          note={
            total.gpuMemory === null
              ? undefined
              : tr('monitoring.appResources.gpuMemory', { memory: formatBytes(total.gpuMemory) })
          }
        >
          <Sparkline values={trend.gpu} color={2} max={percentTop(trend.gpu)} />
        </Card>
        <Card
          label={tr('monitoring.appResources.metricNetwork')}
          value={
            <>
              <span className="rm-down">↓{formatRate(network.receivedRate)}</span>{' '}
              <span className="rm-up">↑{formatRate(network.sentRate)}</span>
            </>
          }
          note={
            counted
              ? tr('monitoring.appResources.networkTotal', {
                  received: formatBytes(network.received),
                  sent: formatBytes(network.sent),
                })
              : undefined
          }
        >
          <TrafficChart trend={trend} />
        </Card>
      </div>
      <div className="rm-stack" aria-hidden="true">
        {parts.map(([part, , color]) => (
          <span
            key={part}
            className={`rm-series-${color}`}
            style={{ flexGrow: report.parts[part].memory }}
          />
        ))}
      </div>
      <table className="app-resources-table">
        <thead>
          <tr>
            <th scope="col">{tr('monitoring.appResources.part')}</th>
            <th scope="col">CPU</th>
            <th scope="col">{tr('monitoring.appResources.memory')}</th>
            <th scope="col">GPU</th>
            <th scope="col">{tr('monitoring.appResources.processes')}</th>
          </tr>
        </thead>
        <tbody>
          {parts.map(([part, label, color]) => (
            <tr key={part}>
              <th scope="row">
                <span className={`rm-dot rm-series-${color}`} aria-hidden="true" />
                {tr(label)}
              </th>
              <ShareCells share={report.parts[part]} />
              <td>{report.parts[part].processes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {report.tabs.length > 0 && (
        <table className="app-resources-table rm-tabs">
          <thead>
            <tr>
              <th scope="col">{tr('monitoring.appResources.tab')}</th>
              <th scope="col">{tr('monitoring.appResources.kind')}</th>
              <th scope="col">{tr('monitoring.appResources.trend')}</th>
              <th scope="col">{tr('monitoring.appResources.tabCpuDown')}</th>
              <th scope="col">{tr('monitoring.appResources.tabMemoryUp')}</th>
            </tr>
          </thead>
          <tbody>
            {sortTabs(report.tabs).map((tab) => (
              <TabRow key={tab.id} tab={tab} trend={history.tabs[tab.id]} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
