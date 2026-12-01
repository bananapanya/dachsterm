import { tr } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { call, errorText, type KubeSettings } from '../../lib/ipc';
import type { ContainerDetail, PodOverview, PodRef, Section } from './detailTypes';
import { filterLines, formatTime } from './podPanel';
import { stateNote } from './polling';
import { formatCpu, formatMemory } from './treeFormat';
import { detailNote, readDetail, useKubeRead } from './useKubeRead';

export type UsageSample = { cpu: number; memory: number };

const stateText = (c: ContainerDetail) =>
  c.state === 'running'
    ? tr('kube.podInfoViews.running')
    : c.reason || c.state || tr('kube.podInfoViews.unknown');

function Trend({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const points = values
    .map((value, at) => `${(at * 100) / (values.length - 1)},${24 - (value / max) * 22}`)
    .join(' ');
  return (
    <svg
      className="kube-trend"
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      role="img"
      aria-label={tr('kube.podInfoViews.mostRecentSamples', {
        label,
        value2: values.length,
      })}
    >
      <polyline
        points={points}
        fill="none"
        stroke="var(--chart-series-1)"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const quantity = (value: number | null, format: (n: number) => string) =>
  value === null ? tr('common.none') : format(value);

function usageLine(
  used: number | undefined,
  request: number | null,
  limit: number | null,
  format: (n: number) => string,
) {
  const base = tr('kube.podInfoViews.requestLimit', {
    value1: quantity(request, format),
    value2: quantity(limit, format),
  });
  if (used === undefined) return base;
  const ratio = limit
    ? tr('kube.podInfoViews.limitOf', { value1: Math.round((used / limit) * 100) })
    : '';
  return tr('kube.podInfoViews.used', { value1: format(used), ratio, base });
}

const sum = (items: ContainerDetail[], pick: (c: ContainerDetail) => number | null) => {
  const values = items.map(pick).filter((value): value is number => value !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
};

export function OverviewView({
  overview,
  usage,
  trend,
}: {
  overview: PodOverview;
  usage: UsageSample | null;
  trend: UsageSample[];
}) {
  const { containers } = overview;
  return (
    <div className="kube-info">
      <dl className="kube-facts">
        <dt>{tr('kube.podInfoViews.status')}</dt>
        <dd>{overview.reason || overview.phase}</dd>
        <dt>{tr('kube.podInfoViews.node')}</dt>
        <dd>{overview.node || tr('kube.podInfoViews.unassigned')}</dd>
        <dt>IP</dt>
        <dd>{overview.podIp || tr('common.none')}</dd>
        <dt>{tr('kube.podInfoViews.createdAt')}</dt>
        <dd>{formatTime(overview.created)}</dd>
        <dt>CPU</dt>
        <dd>
          {usageLine(
            usage?.cpu,
            sum(containers, (c) => c.cpuRequest),
            sum(containers, (c) => c.cpuLimit),
            formatCpu,
          )}
          <Trend values={trend.map((sample) => sample.cpu)} label="CPU" />
        </dd>
        <dt>{tr('kube.podInfoViews.memory')}</dt>
        <dd>
          {usageLine(
            usage?.memory,
            sum(containers, (c) => c.memoryRequest),
            sum(containers, (c) => c.memoryLimit),
            formatMemory,
          )}
          <Trend
            values={trend.map((sample) => sample.memory)}
            label={tr('kube.podInfoViews.memory')}
          />
        </dd>
      </dl>
      <table className="kube-table">
        <thead>
          <tr>
            <th>{tr('kube.podInfoViews.container')}</th>
            <th>{tr('kube.podInfoViews.image')}</th>
            <th>{tr('kube.podInfoViews.status')}</th>
            <th>{tr('kube.podInfoViews.restart')}</th>
            <th>{tr('kube.podInfoViews.lastExit')}</th>
          </tr>
        </thead>
        <tbody>
          {[...overview.initContainers, ...containers].map((c) => (
            <tr key={c.name}>
              <td>{c.name}</td>
              <td className="kube-wrap">{c.image}</td>
              <td>{stateText(c)}</td>
              <td>{c.restarts}</td>
              <td>
                {c.last &&
                  `${c.last.reason} (${c.last.exitCode ?? '?'}) ${formatTime(c.last.finishedAt)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type ReadProps = { connectionId: string; kube: KubeSettings; target: PodRef; tick: number };
const readKey = ({ target, tick }: ReadProps) => `${target.namespace}/${target.name}/${tick}`;

export function EventsView(props: ReadProps) {
  const { connectionId, kube, target } = props;
  const read = useKubeRead(() => readDetail(connectionId, kube, target, 'events'), readKey(props));
  const items = read.data?.data?.kind === 'events' ? read.data.data.items : [];
  const note = detailNote(read.data, read.error);
  return (
    <div className="kube-info">
      {read.loading && <p className="kube-panel-note">{tr('kube.podInfoViews.readingEvent')}</p>}
      {note && <p className="kube-panel-note">{note}</p>}
      {!read.loading && !note && items.length === 0 && (
        <p className="kube-panel-note">{tr('kube.podInfoViews.noEventsEventsAreRetained')}</p>
      )}
      {items.length > 0 && (
        <table className="kube-table">
          <thead>
            <tr>
              <th>{tr('kube.podInfoViews.time')}</th>
              <th>{tr('kube.podInfoViews.type')}</th>
              <th>{tr('kube.podInfoViews.reason')}</th>
              <th>{tr('kube.podInfoViews.count')}</th>
              <th>{tr('kube.podInfoViews.message')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((event, at) => (
              <tr
                key={`${event.time}-${at}`}
                className={event.eventType === 'Warning' ? 'warn' : ''}
              >
                <td>{formatTime(event.time)}</td>
                <td>{event.eventType}</td>
                <td>{event.reason}</td>
                <td>{event.count || ''}</td>
                <td className="kube-wrap">{event.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Read-only and held in memory only: the text can contain values from environment variables. */
export function YamlView(props: ReadProps) {
  const { connectionId, kube, target } = props;
  const read = useKubeRead(() => readDetail(connectionId, kube, target, 'yaml'), readKey(props));
  const text = read.data?.data?.kind === 'yaml' ? read.data.data.text : '';
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState('');
  const body = useRef<HTMLPreElement>(null);
  const shown = query ? filterLines(text, query).join('\n') : text;
  const note = detailNote(read.data, read.error);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [query]);
  return (
    <div className="kube-log-view">
      <div className="kube-panel-tools">
        <input
          type="search"
          aria-label={tr('kube.podInfoViews.yamlSearch')}
          placeholder={tr('kube.podInfoViews.yamlLineSearch')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          disabled={!text}
          onClick={() =>
            void call('clipboard_write_text', { text }).then(
              () => setCopied(tr('kube.podInfoViews.copied')),
              (e: unknown) => setCopied(errorText(e)),
            )
          }
        >
          {tr('common.copy')}
        </button>
        {copied && <span className="kube-panel-note">{copied}</span>}
      </div>
      {note && <p className="kube-panel-note">{note}</p>}
      {read.loading && <p className="kube-panel-note">{tr('kube.podInfoViews.readingYaml')}</p>}
      <pre ref={body} className="kube-log" tabIndex={0} aria-label="YAML">
        {shown}
      </pre>
    </div>
  );
}

function SectionList<T>({
  title,
  section,
  empty,
  render,
}: {
  title: string;
  section: Section<T>;
  empty: string;
  render: (item: T) => string;
}) {
  const failed = section.state.kind !== 'ready';
  return (
    <>
      <h3>{title}</h3>
      {failed && <p className="kube-panel-note">{stateNote(section.state)}</p>}
      {!failed && section.items.length === 0 && <p className="kube-panel-note">{empty}</p>}
      <ul>
        {section.items.map((item) => (
          <li key={render(item)}>{render(item)}</li>
        ))}
      </ul>
    </>
  );
}

const rotation = (value: boolean | null) =>
  value === true
    ? tr('kube.podInfoViews.includeRotation')
    : value === false
      ? tr('kube.podInfoViews.excludeRotationNotReady')
      : tr('kube.podInfoViews.noEndpoint');

export function RelationsView(props: ReadProps) {
  const { connectionId, kube, target } = props;
  const read = useKubeRead(
    () => readDetail(connectionId, kube, target, 'relations'),
    readKey(props),
  );
  const data = read.data?.data?.kind === 'relations' ? read.data.data : null;
  const note = detailNote(read.data, read.error);
  return (
    <div className="kube-info">
      {read.loading && (
        <p className="kube-panel-note">{tr('kube.podInfoViews.readingRelationships')}</p>
      )}
      {note && <p className="kube-panel-note">{note}</p>}
      {data && (
        <>
          <SectionList
            title="Service"
            section={data.services}
            empty={tr('kube.podInfoViews.noServiceSelectsThisPod')}
            render={(item) => `${item.name} · ${rotation(item.inRotation)}`}
          />
          <SectionList
            title="Ingress"
            section={data.ingresses}
            empty={tr('kube.podInfoViews.noConnectedIngress')}
            render={(item) =>
              `${item.name} · ${item.hosts.join(', ') || tr('kube.podInfoViews.noHost')} → ${item.services.join(', ')}`
            }
          />
          <SectionList
            title="NetworkPolicy"
            section={data.networkPolicies}
            empty={tr('kube.podInfoViews.noApplicableNetworkpolicy')}
            render={(item) => item}
          />
          <h3>PVC</h3>
          {data.pvcs.length === 0 && <p className="kube-panel-note">{tr('common.none')}</p>}
          <ul>
            {data.pvcs.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          <h3>ConfigMap</h3>
          {data.configMaps.length === 0 && <p className="kube-panel-note">{tr('common.none')}</p>}
          <ul>
            {data.configMaps.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
