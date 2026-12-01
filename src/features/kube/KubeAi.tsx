import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { MetricChart } from '../../components/MetricChart';
import {
  formatCount,
  formatMemory,
  formatPercent,
  formatPlain,
  formatSeconds,
  statusText,
} from './aiFormat';
import {
  ALL_MODELS,
  NO_MODEL_LABEL,
  type GpuNode,
  type ModelGroup,
  type PodGpu,
  type PodRow,
  type Trend,
} from './aiModel';
import type { ModelValues } from './aiValues';
import type { PodRef } from './detailTypes';
import { stateNote } from './polling';
import { useWorkers } from './workerContext';
import { verdictLine } from './workers';
import './kubeAi.css';

const COLUMNS = 13;

function ValueCells({ values, gpu }: { values: ModelValues; gpu: PodGpu | null }) {
  return (
    <>
      <td>{formatCount(values.run)}</td>
      <td className={values.wait ? 'warn' : undefined}>{formatCount(values.wait)}</td>
      <td>{values.doneDelta === null ? '-' : `+${formatCount(values.doneDelta)}`}</td>
      <td>{formatCount(values.donePerMinute)}</td>
      <td>{formatPercent(values.kv)}</td>
      <td>{formatCount(values.outputRate)}</td>
      <td>{formatCount(values.inputRate)}</td>
      <td>{formatSeconds(values.ttft)}</td>
      <td>{formatSeconds(values.e2e)}</td>
      <td>{formatSeconds(values.queue)}</td>
      <td>{formatPercent(gpu?.util ?? null)}</td>
      <td>{formatMemory(gpu?.used ?? null, gpu?.total ?? null)}</td>
    </>
  );
}

function PodLine({
  row,
  now,
  openRuntime,
}: {
  row: PodRow;
  now: number;
  openRuntime: (pod: PodRef) => void;
}) {
  return (
    <tr className={row.stalled ? 'warn' : undefined}>
      <td className="kube-ai-name">
        <button
          type="button"
          className="kube-ai-pod"
          title={`${row.namespace}/${row.pod} · ${row.node}`}
          onClick={() => openRuntime({ namespace: row.namespace, name: row.pod })}
        >
          {row.pod}
        </button>
        {row.stalled && <em> ⚠ {verdictLine(row.stalled, now)}</em>}
      </td>
      {row.values ? (
        <ValueCells values={row.values} gpu={row.gpu} />
      ) : (
        <td colSpan={COLUMNS - 1} className="kube-ai-failed" title={row.endpoint}>
          {statusText[row.status]}
        </td>
      )}
    </tr>
  );
}

function ModelLines({
  group,
  now,
  folded,
  toggle,
  openRuntime,
}: {
  group: ModelGroup;
  now: number;
  folded: boolean;
  toggle: () => void;
  openRuntime: (pod: PodRef) => void;
}) {
  const name = group.model || NO_MODEL_LABEL;
  return (
    <>
      <tr className="kube-ai-model">
        <td className="kube-ai-name">
          <button type="button" aria-expanded={!folded} onClick={toggle} title={name}>
            <span aria-hidden="true">{folded ? '▸' : '▾'}</span> {name}
          </button>
          <span className={group.ok < group.rows.length ? 'kube-ai-short' : 'kube-ai-count'}>
            {' '}
            {group.ok}/{group.rows.length}
          </span>
        </td>
        <ValueCells values={group.values} gpu={group.gpu} />
      </tr>
      {!folded &&
        group.rows.map((row) => (
          <PodLine key={row.key} row={row} now={now} openRuntime={openRuntime} />
        ))}
    </>
  );
}

function Trends({ trend }: { trend: Trend | undefined }) {
  if (!trend) return null;
  const top = (values: (number | null)[]) => Math.max(1, ...values.map((v) => v ?? 0));
  return (
    <div className="kube-ai-charts">
      <MetricChart
        label={tr('kube.kubeAi.run')}
        values={trend.run}
        unit=""
        max={top(trend.run)}
        color={1}
      />
      <MetricChart
        label={tr('kube.kubeAi.waiting')}
        values={trend.wait}
        unit=""
        max={top(trend.wait)}
        color={2}
      />
      <MetricChart
        label={tr('kube.kubeAi.requestsPerSecond')}
        values={trend.donePerMinute}
        unit=""
        max={top(trend.donePerMinute)}
        color={3}
      />
      <MetricChart
        label={tr('kube.kubeAi.kvCache')}
        values={trend.kv}
        unit="%"
        max={100}
        color={4}
      />
    </div>
  );
}

function GpuSection({
  nodes,
  folded,
  toggle,
}: {
  nodes: GpuNode[];
  folded: Set<string>;
  toggle: (key: string) => void;
}) {
  return (
    <section aria-label="GPU">
      <h3>GPU</h3>
      <table className="kube-table kube-ai-table">
        <thead>
          <tr>
            <th>{tr('kube.kubeAi.nodeDevice')}</th>
            <th>{tr('kube.kubeAi.utilization')}</th>
            <th>VRAM</th>
            <th>{tr('kube.kubeAi.temperature')}</th>
            <th>{tr('kube.kubeAi.power')}</th>
            <th>{tr('kube.kubeAi.pod')}</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((node) => {
            const closed = folded.has(`gpu:${node.node}`);
            return (
              <NodeLines
                key={node.node}
                node={node}
                closed={closed}
                toggle={() => toggle(`gpu:${node.node}`)}
              />
            );
          })}
        </tbody>
      </table>
      <p className="kube-panel-note">{tr('kube.kubeAi.gpuValueIsBasedOn')}</p>
    </section>
  );
}

function NodeLines({
  node,
  closed,
  toggle,
}: {
  node: GpuNode;
  closed: boolean;
  toggle: () => void;
}) {
  return (
    <>
      <tr className="kube-ai-model">
        <td className="kube-ai-name">
          <button type="button" aria-expanded={!closed} onClick={toggle} title={node.node}>
            <span aria-hidden="true">{closed ? '▸' : '▾'}</span> {node.node}
          </button>
          <span className="kube-ai-count">
            {richText('kube.kubeAi.gpuUnits', { value1: node.devices.length })}
          </span>
        </td>
        <td>
          {richText('kube.kubeAi.averageMaximum', {
            value1: formatPercent(node.utilAverage),
            value2: formatPercent(node.utilMax),
          })}
        </td>
        <td>{formatMemory(node.used, node.total)}</td>
        <td>{formatPlain(node.tempMax, '°C')}</td>
        <td>{formatPlain(node.power, 'W')}</td>
        <td />
      </tr>
      {!closed &&
        node.devices.map((device) => (
          <tr key={device.id}>
            <td className="kube-ai-name">
              <span className="kube-ai-device" title={device.id}>
                #{device.gpu || '-'} {device.model || 'GPU'}
              </span>
            </td>
            <td>{formatPercent(device.util)}</td>
            <td>{formatMemory(device.used, device.total)}</td>
            <td>{formatPlain(device.temp, '°C')}</td>
            <td>{formatPlain(device.power, 'W')}</td>
            <td className="kube-wrap">{device.pods.join(', ') || '-'}</td>
          </tr>
        ))}
    </>
  );
}

/** Model > pod table with trends and the GPU devices. Everything shown here was read by `kube_ai`. */
export function KubeAi({ openRuntime }: { openRuntime: (pod: PodRef) => void }) {
  const { ai } = useWorkers();
  const { setFast, view, read, trends, error } = ai;
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [chosen, setChosen] = useState(ALL_MODELS);
  useEffect(() => {
    setFast(true);
    return () => setFast(false);
  }, [setFast]);

  const toggle = (key: string) =>
    setFolded((now) => {
      const next = new Set(now);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const groups = view?.groups ?? [];
  const failedExporters = read?.exporters.filter((item) => item.status !== 'ok') ?? [];
  const trendKey = chosen in trends ? chosen : ALL_MODELS;
  const notReady = read && read.state.kind !== 'ready' ? stateNote(read.state) : '';

  return (
    <div className="kube-ai">
      <div className="kube-ai-summary">
        <strong>
          {richText('kube.kubeAi.run2', { value1: formatCount(view?.all.run ?? null) })}
        </strong>
        <strong>
          {richText('kube.kubeAi.waiting2', { value1: formatCount(view?.all.wait ?? null) })}
        </strong>
        <span>
          {richText('kube.kubeAi.completedPerMinute', {
            value1: formatCount(view?.all.donePerMinute ?? null),
          })}
        </span>
        <span>
          {richText('kube.kubeAi.outputTokensPerSecond', {
            value1: formatCount(view?.all.outputRate ?? null),
          })}
        </span>
        <span>KV {formatPercent(view?.all.kv ?? null)}</span>
        <span className="kube-ai-hint">{tr('kube.kubeAi.runningAndWaitingAreInference')}</span>
      </div>
      {error && <p role="alert">{error}</p>}
      {notReady && (
        <p className="kube-panel-note" role="status">
          {notReady}
        </p>
      )}
      {!view && !notReady && !error && (
        <p className="kube-panel-note">{tr('kube.kubeAi.searchingForVllmGpuPod')}</p>
      )}
      {view && groups.length === 0 && view.nodes.length === 0 && (
        <p className="kube-panel-note">{tr('kube.kubeAi.failedToFindVllmGpu')}</p>
      )}
      {read && read.capped > 0 && (
        <p className="kube-panel-note">
          {richText('kube.kubeAi.theTargetHasTooMany', { capped: read.capped })}
        </p>
      )}
      {read?.gpuRestricted && (
        <p className="kube-panel-note">{tr('kube.kubeAi.doesNotHavePermissionTo')}</p>
      )}
      {groups.length > 0 && (
        <>
          <table className="kube-table kube-ai-table">
            <thead>
              <tr>
                <th>{tr('kube.kubeAi.modelPod')}</th>
                <th>{tr('kube.kubeAi.run')}</th>
                <th>{tr('kube.kubeAi.waiting')}</th>
                <th>{tr('kube.kubeAi.completed')}</th>
                <th>{tr('kube.kubeAi.tokensSecond')}</th>
                <th>KV</th>
                <th>{tr('kube.kubeAi.outputTokS')}</th>
                <th>{tr('kube.kubeAi.inputTokS')}</th>
                <th>{tr('kube.kubeAi.firstToken')}</th>
                <th>{tr('kube.kubeAi.response')}</th>
                <th>{tr('kube.kubeAi.queueWait')}</th>
                <th>GPU</th>
                <th>VRAM</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <ModelLines
                  key={group.model}
                  group={group}
                  now={view?.at ?? 0}
                  folded={folded.has(group.model)}
                  toggle={() => toggle(group.model)}
                  openRuntime={openRuntime}
                />
              ))}
            </tbody>
          </table>
          <div className="kube-ai-trend-head">
            <h3>{tr('kube.kubeAi.trend')}</h3>
            <select
              aria-label={tr('kube.kubeAi.trendModel')}
              value={trendKey}
              onChange={(event) => setChosen(event.target.value)}
            >
              <option value={ALL_MODELS}>{tr('kube.kubeAi.allModels')}</option>
              {groups.map((group) => (
                <option key={group.model} value={group.model}>
                  {group.model || NO_MODEL_LABEL}
                </option>
              ))}
            </select>
          </div>
          <Trends trend={trends[trendKey]} />
        </>
      )}
      {view && view.nodes.length > 0 && (
        <GpuSection nodes={view.nodes} folded={folded} toggle={toggle} />
      )}
      {failedExporters.map((item) => (
        <p key={`${item.namespace}/${item.pod}`} className="kube-panel-note" title={item.endpoint}>
          GPU exporter {item.namespace}/{item.pod}: {statusText[item.status]}
        </p>
      ))}
    </div>
  );
}
