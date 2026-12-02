import { richText, tr } from '../../lib/i18n';
import type { ReactNode } from 'react';
import { stateNote } from './polling';
import {
  formatAgeSeconds,
  groupProcesses,
  isNearLimit,
  percentOf,
  processStateLabel,
  runtimeGrowth,
  tcpRows,
} from './runtimeModel';
import type { MetricsRead, Runtime } from './runtimeTypes';

/** One titled block of the runtime tab; `tools` sits at the right of the title. */
export function RuntimePanel({
  label,
  tools,
  children,
}: {
  label: string;
  tools?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="kube-rt-panel" aria-label={label}>
      <div className="kube-rt-head">
        <h3>{label}</h3>
        {tools && <div className="kube-rt-tools">{tools}</div>}
      </div>
      {children}
    </section>
  );
}

/** A count that is quiet at zero and warns when it rose since the last collection. */
function Stat({
  label,
  value,
  growth = 0,
}: {
  label: string;
  value: number | null;
  growth?: number;
}) {
  const tone = growth > 0 ? 'rising' : value === null || value === 0 ? 'idle' : '';
  return (
    <div className={`kube-rt-stat ${tone}`}>
      <dt>{label}</dt>
      <dd>
        {value ?? '-'}
        {growth > 0 && (
          <small title={tr('kube.runtimeSections.increasedFromPreviousCollection')}>
            +{growth}
          </small>
        )}
      </dd>
    </div>
  );
}

export function ThreadsSection({ read, loading }: { read: MetricsRead | null; loading: boolean }) {
  const forbidden = read?.state.kind === 'forbidden';
  const containers = read?.data?.kind === 'threads' ? read.data.containers : null;
  return (
    <RuntimePanel label={tr('kube.runtimeSections.containerThread')}>
      {loading && <p className="kube-rt-note">{tr('kube.runtimeSections.readingNodeMetrics')}</p>}
      {forbidden && (
        <p className="kube-rt-note" role="status">
          {tr('kube.runtimeSections.cannotReadNodeMetricsDue')}
        </p>
      )}
      {read && !forbidden && read.state.kind !== 'ready' && (
        <p className="kube-rt-note">{stateNote(read.state)}</p>
      )}
      {containers?.length === 0 && (
        <p className="kube-rt-note">{tr('kube.runtimeSections.noThreadCountForThis')}</p>
      )}
      {containers && containers.length > 0 && (
        <dl className="kube-rt-stats">
          {containers.map((item) => (
            <Stat key={item.container} label={item.container} value={item.threads} />
          ))}
        </dl>
      )}
    </RuntimePanel>
  );
}

export function ProcessesSection({ runtime }: { runtime: Runtime }) {
  const groups = groupProcesses(runtime.processes);
  return (
    <div>
      <h4>{tr('kube.runtimeSections.processesWorkers')}</h4>
      <table className="kube-table">
        <thead>
          <tr>
            <th>{tr('common.name')}</th>
            <th className="num">{tr('kube.runtimeSections.count')}</th>
            <th className="num">{tr('kube.runtimeSections.threads')}</th>
            <th className="num">FD</th>
            <th className="num" title={tr('kube.runtimeSections.ratioOfAProcessUsing')}>
              {tr('kube.runtimeSections.limit')}
            </th>
            <th className="num">{tr('kube.runtimeSections.executionTime')}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => {
            const { fullest } = group;
            const near = fullest !== null && isNearLimit(fullest.fds, fullest.limit);
            return (
              <tr key={group.name} className={near ? 'warn' : undefined}>
                <td className="kube-wrap">{group.name}</td>
                <td className="num">{group.count}</td>
                <td className="num">{group.threads}</td>
                <td className="num">{group.fds ?? '-'}</td>
                <td
                  className="num"
                  title={
                    fullest
                      ? tr('kube.runtimeSections.maximumPerProcess', {
                          fds: fullest.fds,
                          limit: fullest.limit,
                        })
                      : undefined
                  }
                >
                  {fullest ? percentOf(fullest.fds, fullest.limit) : '-'}
                </td>
                <td className="num">{formatAgeSeconds(group.oldestSeconds)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {runtime.truncated && (
        <p className="kube-rt-note">{tr('kube.runtimeSections.tooManyProcessesOnlyA')}</p>
      )}
      <details className="kube-rt-each">
        <summary>
          {richText('kube.runtimeSections.processViewEntries', {
            value1: runtime.processes.length,
          })}
        </summary>
        <div className="kube-rt-scroll">
          <table className="kube-table">
            <thead>
              <tr>
                <th className="num">PID</th>
                <th>{tr('common.name')}</th>
                <th>{tr('kube.runtimeSections.status')}</th>
                <th className="num">{tr('kube.runtimeSections.threads')}</th>
                <th className="num">FD</th>
              </tr>
            </thead>
            <tbody>
              {runtime.processes.map((item) => {
                const near =
                  item.fds !== null && item.fdLimit !== null && isNearLimit(item.fds, item.fdLimit);
                return (
                  <tr key={item.pid} className={near || item.state === 'Z' ? 'warn' : undefined}>
                    <td className="num">{item.pid}</td>
                    <td className="kube-wrap">{item.name}</td>
                    <td>{processStateLabel(item.state)}</td>
                    <td className="num">{item.threads}</td>
                    <td className="num">
                      {item.fds ?? '-'}
                      {item.fdLimit !== null && ` / ${item.fdLimit}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function ConnectionsSection({
  current,
  previous,
}: {
  current: Runtime;
  previous: Runtime | null;
}) {
  const growth = runtimeGrowth(current, previous);
  const { listen, counters } = current;
  return (
    <div>
      <h4>{tr('kube.runtimeSections.tcpConnections')}</h4>
      <dl className="kube-rt-stats">
        {tcpRows(current.tcp).map(([name, value]) => (
          <Stat
            key={name}
            label={name}
            value={value}
            growth={name === 'CLOSE_WAIT' ? growth.closeWait : 0}
          />
        ))}
      </dl>
      <h4>{tr('kube.runtimeSections.listenPorts')}</h4>
      {listen.length === 0 && (
        <p className="kube-rt-note">{tr('kube.runtimeSections.noOpenPorts')}</p>
      )}
      {listen.length > 0 && (
        <table className="kube-table">
          <thead>
            <tr>
              <th>{tr('common.port')}</th>
              <th className="num">{tr('kube.runtimeSections.waitingQueue')}</th>
            </tr>
          </thead>
          <tbody>
            {listen.map((item) => (
              <tr
                key={item.port}
                className={isNearLimit(item.queued, item.backlog) ? 'warn' : undefined}
              >
                <td>{item.port}</td>
                <td className="num">
                  {item.queued} / {item.backlog}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h4>{tr('kube.runtimeSections.cumulative')}</h4>
      <dl className="kube-rt-stats">
        <Stat
          label={tr('kube.runtimeSections.synQueueOverflow')}
          value={counters.listenOverflows}
          growth={growth.listenOverflows}
        />
        <Stat
          label={tr('kube.runtimeSections.drop')}
          value={counters.listenDrops}
          growth={growth.listenDrops}
        />
        <Stat label={tr('kube.runtimeSections.retry')} value={counters.retransmitted} />
      </dl>
    </div>
  );
}
