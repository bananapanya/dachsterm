import { useLocalizedMemo, onLocaleChange, richText, tr } from '../../lib/i18n';
import { memo, useCallback, useState, type ReactNode } from 'react';
import { ContextMenu, type MenuPoint, type MenuRequest } from '../../components/ContextMenu';
import { MetricChart } from '../../components/MetricChart';
import { ItemRow, TargetMenu } from './DashboardRows';
import type { PodRef } from './detailTypes';
import { WorkerPanel } from './WorkerPanel';
import { IngressPanel } from './IngressPanel';
import {
  buildDashboard,
  share,
  type Amount,
  type Capped,
  type NodeBar,
  type Part,
  type Resources,
  type TopRow,
} from './dashboard';
import type { DashboardHistory } from './dashboardHistory';
import type { IngressData } from './ingressModel';
import { scopeOfTarget, type SearchScope } from './logSearchModel';
import { ageAgo, type SnapshotStore } from './polling';
import { formatCpu, formatMemory, statusMark } from './treeFormat';
import type { Health } from './treePods';
import type { TreeTarget } from './treeReveal';
import './kubeDashboard.css';

function buildNoProblem() {
  return tr('kube.kubeDashboard.normal');
}
let NO_PROBLEM = buildNoProblem();
onLocaleChange(() => {
  NO_PROBLEM = buildNoProblem();
});

type Format = (value: number) => string;

export const Mark = ({ health }: { health: Health }) => (
  <span className={`kube-health ${health}`} aria-hidden="true">
    {statusMark[health]}
  </span>
);

export function Panel<T>({
  title,
  part,
  wide,
  children,
}: {
  title: string;
  part: Part<T>;
  wide?: boolean;
  children: (value: T) => ReactNode;
}) {
  return (
    <section className={`kube-dash-panel ${wide ? 'wide' : ''}`} aria-label={title}>
      <h3>{title}</h3>
      {part.state === 'ready' ? (
        children(part.value)
      ) : (
        <p className="kube-dash-empty">
          {part.state === 'waiting' ? tr('kube.kubeDashboard.loading') : part.reason}
        </p>
      )}
    </section>
  );
}

export function Rows<T>({
  list,
  empty,
  children,
}: {
  list: Capped<T>;
  empty: string;
  children: (item: T) => ReactNode;
}) {
  if (!list.items.length) return <p className="kube-dash-empty">{empty}</p>;
  return (
    <>
      <ul className="kube-dash-list">{list.items.map(children)}</ul>
      {list.more > 0 && (
        <p className="kube-dash-more">
          {richText('kube.kubeDashboard.external', { more: list.more })}
        </p>
      )}
    </>
  );
}

function Meter({ amount }: { amount: Amount }) {
  const fill = share(amount.used ?? amount.requested, amount.allocatable) ?? 0;
  const mark = amount.used === null ? null : share(amount.requested, amount.allocatable);
  return (
    <span className="kube-dash-meter" aria-hidden="true">
      <span className="kube-dash-meter-fill" style={{ width: `${Math.min(100, fill)}%` }} />
      {mark !== null && (
        <span className="kube-dash-meter-mark" style={{ left: `${Math.min(100, mark)}%` }} />
      )}
    </span>
  );
}

function amountText(amount: Amount, format: Format) {
  const text = (value: number | null) => (value === null ? '-' : format(value));
  const percent = (value: number | null) => {
    const ratio = share(value, amount.allocatable);
    return ratio === null ? '' : ` (${ratio}%)`;
  };
  return [
    amount.used !== null &&
      tr('kube.kubeDashboard.use', { value1: text(amount.used), value2: percent(amount.used) }),
    tr('kube.kubeDashboard.request', {
      value1: text(amount.requested),
      value2: percent(amount.requested),
    }),
    tr('kube.kubeDashboard.allocated', { value1: text(amount.allocatable) }),
  ]
    .filter(Boolean)
    .join(' · ');
}

function Total({ label, amount, format }: { label: string; amount: Amount; format: Format }) {
  return (
    <div className="kube-dash-total">
      <strong>{label}</strong>
      <Meter amount={amount} />
      <span>{amountText(amount, format)}</span>
    </div>
  );
}

function NodeRow({ bar, reveal }: { bar: NodeBar; reveal: (target: TreeTarget) => void }) {
  return (
    <li>
      <ItemRow target={{ type: 'node', name: bar.name }} reveal={reveal} className="node">
        <span className="kube-dash-name">
          <Mark health={bar.health} /> {bar.name}
          {bar.health !== 'ok' && <small> {bar.status}</small>}
        </span>
        <Meter amount={bar.cpu} />
        <span title={amountText(bar.cpu, formatCpu)}>
          CPU {share(bar.cpu.used ?? bar.cpu.requested, bar.cpu.allocatable) ?? '-'}%
        </span>
        <Meter amount={bar.memory} />
        <span title={amountText(bar.memory, formatMemory)}>
          {richText('kube.kubeDashboard.memory2', {
            value1: share(bar.memory.used ?? bar.memory.requested, bar.memory.allocatable) ?? '-',
          })}
        </span>
      </ItemRow>
    </li>
  );
}

function ResourcesBody({
  value,
  scope,
  usageNote,
  cpu,
  memory,
  reveal,
}: {
  value: Resources;
  scope: string;
  usageNote: string;
  cpu: (number | null)[];
  memory: (number | null)[];
  reveal: (target: TreeTarget) => void;
}) {
  return (
    <>
      <Total label="CPU" amount={value.cpu} format={formatCpu} />
      <Total label={tr('kube.kubeDashboard.memory')} amount={value.memory} format={formatMemory} />
      {scope && (
        <p className="kube-dash-note">
          {richText('kube.kubeDashboard.requestCountAggregatesOnlyNamespace', { scope })}
        </p>
      )}
      {usageNote && <p className="kube-dash-note">{usageNote}</p>}
      {!usageNote && cpu.length > 1 && (
        <div className="kube-dash-trend">
          <MetricChart
            label={tr('kube.kubeDashboard.cpuTrend')}
            values={cpu}
            unit="%"
            max={100}
            color={1}
          />
          <MetricChart
            label={tr('kube.kubeDashboard.memoryTrend')}
            values={memory}
            unit="%"
            max={100}
            color={2}
          />
        </div>
      )}
      <Rows list={value.nodes} empty={tr('kube.kubeDashboard.noNodesAvailable')}>
        {(bar) => <NodeRow key={bar.name} bar={bar} reveal={reveal} />}
      </Rows>
    </>
  );
}

function TopColumn({
  title,
  rows,
  format,
  reveal,
}: {
  title: string;
  rows: TopRow[];
  format: Format;
  reveal: (target: TreeTarget) => void;
}) {
  return (
    <div>
      <h4>{title}</h4>
      <Rows list={{ items: rows, more: 0 }} empty={tr('kube.kubeDashboard.podNotFound')}>
        {(row) => (
          <li key={row.key}>
            <ItemRow target={row.target} reveal={reveal} className="top">
              <span className="kube-dash-name" title={`${row.namespace}/${row.name}`}>
                {row.name}
              </span>
              <span>{format(row.value)}</span>
              <span title={tr('kube.kubeDashboard.limitVsLimit')}>
                {row.ofLimit === null ? tr('kube.kubeDashboard.noLimit') : `${row.ofLimit}%`}
              </span>
            </ItemRow>
          </li>
        )}
      </Rows>
    </div>
  );
}

/** Reads only what the tree already polls, so opening this screen adds no query to the cluster. */
export const KubeDashboard = memo(function KubeDashboard({
  store,
  history,
  namespace,
  reveal,
  searchLogs,
  openRuntime,
  ingress,
  openIngress,
}: {
  store: SnapshotStore;
  history: DashboardHistory;
  ingress: IngressData;
  openIngress: (host: string) => void;
  /** The session's namespace, empty for all. Nodes are cluster-wide even when this is set. */
  namespace: string;
  reveal: (target: TreeTarget) => void;
  searchLogs: (scope: SearchScope) => void;
  openRuntime: (pod: PodRef) => void;
}) {
  const board = useLocalizedMemo(() => buildDashboard(store, history), [store, history]);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const targetMenu = useCallback(
    (target: TreeTarget, at: MenuPoint) => {
      const scope = scopeOfTarget(target);
      setMenu({
        at,
        items: [
          { label: tr('kube.kubeDashboard.viewInTree'), run: () => reveal(target) },
          ...(scope
            ? [{ label: tr('kube.kubeDashboard.logSearch'), run: () => searchLogs(scope) }]
            : []),
        ],
      });
    },
    [reveal, searchLogs],
  );
  return (
    <TargetMenu.Provider value={targetMenu}>
      <div className="kube-dash" role="tabpanel" aria-label={tr('kube.kubeDashboard.dashboard')}>
        {board.stale && (
          <p className="kube-dash-stale" role="status">
            {richText('kube.kubeDashboard.lastReceivedData', { stale: board.stale })}
          </p>
        )}
        <div className="kube-dash-grid">
          <section className="kube-dash-panel" aria-label={tr('kube.kubeDashboard.status')}>
            <h3>{tr('kube.kubeDashboard.status')}</h3>
            <dl className="kube-dash-counts">
              <dt>{tr('kube.kubeDashboard.node')}</dt>
              <dd>
                {partText(board.nodes, (v) =>
                  tr('kube.kubeDashboard.ready', { ready: v.ready, total: v.total }),
                )}
              </dd>
              <dt>{tr('kube.kubeDashboard.pod')}</dt>
              <dd>
                {partText(board.pods, (v) => (
                  <>
                    {richText('kube.kubeDashboard.value', {
                      total: v.total,
                      value2: v.statuses.map((item) => (
                        <span key={item.status} className="kube-dash-chip">
                          <Mark health={item.health} /> {item.status} {item.count}
                        </span>
                      )),
                    })}
                  </>
                ))}
              </dd>
              <dt>{tr('kube.kubeDashboard.workload')}</dt>
              <dd>
                {partText(board.workloads, (list) =>
                  list.length
                    ? list.map((item) => (
                        <span key={item.kind} className="kube-dash-chip">
                          {item.kind} {item.ready}/{item.total}
                        </span>
                      ))
                    : tr('common.none'),
                )}
              </dd>
            </dl>
          </section>

          <Panel title={tr('kube.kubeDashboard.restartError')} part={board.troubles}>
            {(list) => (
              <Rows list={list} empty={NO_PROBLEM}>
                {(row) => (
                  <li key={row.key}>
                    <ItemRow target={row.target} reveal={reveal} className="trouble">
                      <span className="kube-dash-name" title={`${row.namespace}/${row.name}`}>
                        <Mark health={row.health} /> {row.name}
                      </span>
                      <span className="kube-dash-reason" title={row.detail}>
                        {row.detail}
                      </span>
                      <span>
                        {richText('kube.kubeDashboard.restart', {
                          restarts: row.restarts,
                          value2: row.increase > 0 && (
                            <b
                              className="kube-restart-recent"
                              title={tr('kube.kubeDashboard.increasedAfterOpeningThisScreen')}
                            >
                              {' '}
                              +{row.increase}
                            </b>
                          ),
                        })}
                      </span>
                      <span>{row.lastAt === null ? '' : ageAgo(board.now - row.lastAt)}</span>
                    </ItemRow>
                  </li>
                )}
              </Rows>
            )}
          </Panel>

          <Panel title={tr('kube.kubeDashboard.incompleteWorkload')} part={board.under}>
            {(list) => (
              <Rows list={list} empty={NO_PROBLEM}>
                {(row) => (
                  <li key={row.key}>
                    <ItemRow target={row.target} reveal={reveal} className="under">
                      <span className="kube-dash-name" title={row.namespace}>
                        <Mark health="warn" /> {row.kind}/{row.name}
                      </span>
                      <span>
                        {richText('kube.kubeDashboard.ready2', {
                          ready: row.ready,
                          desired: row.desired,
                        })}
                      </span>
                    </ItemRow>
                  </li>
                )}
              </Rows>
            )}
          </Panel>

          <Panel title={tr('kube.kubeDashboard.allResources')} part={board.resources} wide>
            {(value) => (
              <ResourcesBody
                value={value}
                scope={namespace}
                usageNote={board.usageNote}
                cpu={history.trend.map((sample) => sample.cpu)}
                memory={history.trend.map((sample) => sample.memory)}
                reveal={reveal}
              />
            )}
          </Panel>

          <Panel title={tr('kube.kubeDashboard.resourceTop')} part={board.top}>
            {(top) => (
              <>
                {top.basis === 'request' && (
                  <p className="kube-dash-note">{tr('kube.kubeDashboard.basedOnRequestVolume')}</p>
                )}
                <div className="kube-dash-top">
                  <TopColumn title="CPU" rows={top.cpu} format={formatCpu} reveal={reveal} />
                  <TopColumn
                    title={tr('kube.kubeDashboard.memory')}
                    rows={top.memory}
                    format={formatMemory}
                    reveal={reveal}
                  />
                </div>
              </>
            )}
          </Panel>

          <IngressPanel data={ingress} open={openIngress} />

          <WorkerPanel now={board.now} reveal={reveal} openRuntime={openRuntime} />

          <Panel title={tr('kube.kubeDashboard.recentWarnings')} part={board.warnings} wide>
            {(list) => (
              <Rows list={list} empty={NO_PROBLEM}>
                {(row) => (
                  <li key={row.key}>
                    <ItemRow target={row.target} reveal={reveal} className="warning">
                      <span>{ageAgo(board.warningsNow - row.at)}</span>
                      <span>{row.reason}</span>
                      <span className="kube-dash-name">{row.object}</span>
                      <span className="kube-dash-reason" title={row.message}>
                        {row.message}
                      </span>
                    </ItemRow>
                  </li>
                )}
              </Rows>
            )}
          </Panel>
        </div>
        {menu && (
          <ContextMenu
            label={tr('kube.kubeDashboard.dashboardMenu')}
            at={menu.at}
            items={menu.items}
            close={() => setMenu(null)}
          />
        )}
      </div>
    </TargetMenu.Provider>
  );
});

function partText<T>(part: Part<T>, ready: (value: T) => ReactNode) {
  if (part.state === 'ready') return ready(part.value);
  return part.state === 'waiting' ? tr('kube.kubeDashboard.loading') : part.reason;
}
