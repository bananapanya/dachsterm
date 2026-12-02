import { richText, tr } from '../../lib/i18n';
import { useMemo, useState, type FormEvent } from 'react';
import {
  ContextMenu,
  anchorBelow,
  isMenuKey,
  type MenuRequest,
} from '../../components/ContextMenu';
import { call, errorText, type KubeSettings } from '../../lib/ipc';
import type { PodOverview, PodRef } from './detailTypes';
import { stateNote } from './polling';
import { RuntimePanel } from './RuntimeSections';
import {
  candidateLabel,
  formatMetric,
  metricRows,
  parsePort,
  roleLabels,
  roleNames,
  shownMetricRows,
  type MetricRow,
  type RoleName,
} from './runtimeModel';
import type { MetricCandidate, MetricSource, MetricsRead } from './runtimeTypes';
import { ownerOf } from './tree';
import { useKubeRead } from './useKubeRead';
import { useWorkers } from './workerContext';
import { WATCH_CONCURRENCY } from './workerSchedule';
import { DEFAULT_MINUTES, MAX_MINUTES, MIN_MINUTES, metricReadNote } from './workers';

type Checked = { candidate: MetricCandidate; note: string; count: number | null };
type Discovery = { checked: Checked[]; note: string };
type Listing = { rows: MetricRow[] | null; total: number; note: string };
type MetricsCall = (metrics: object) => Promise<MetricsRead>;

const toSource = ({ port, path, https }: MetricSource): MetricSource => ({ port, path, https });

const sameSource = (a: MetricSource | null, b: MetricSource) =>
  a?.port === b.port && a.path === b.path && a.https === b.https;

/** The candidates in the pod's spec, each tried without reading its whole answer. */
async function discover(metricsCall: MetricsCall): Promise<Discovery> {
  const answer = await metricsCall({ kind: 'candidates' });
  if (answer.state.kind !== 'ready' || answer.data?.kind !== 'candidates')
    return { checked: [], note: stateNote(answer.state) };
  const items = answer.data.items;
  const checked: Checked[] = items.map((candidate) => ({ candidate, note: '', count: null }));
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      const read = await metricsCall({ kind: 'pod', ...toSource(items[index]), only: [] }).catch(
        (error: unknown): MetricsRead => ({
          state: { kind: 'unknown', message: errorText(error) },
          data: null,
          elapsedMs: 0,
        }),
      );
      checked[index] = {
        candidate: items[index],
        note: metricReadNote(read),
        count: read.data?.kind === 'series' ? read.data.total : null,
      };
    }
  };
  await Promise.all(Array.from({ length: WATCH_CONCURRENCY }, worker));
  return { checked, note: '' };
}

async function readListing(metricsCall: MetricsCall, source: MetricSource): Promise<Listing> {
  const read = await metricsCall({ kind: 'pod', ...source, only: null });
  const note = metricReadNote(read);
  if (note || read.data?.kind !== 'series') return { rows: null, total: 0, note };
  return { rows: metricRows(read.data.items), total: read.data.total, note: '' };
}

/** Finds where the pod serves metrics, lets the user read one, and turns watching on or off. */
export function PodMetricsView({
  connectionId,
  kube,
  target,
  overview,
  workloadKey,
  container,
  tick,
  requestConsent,
}: {
  connectionId: string;
  kube: KubeSettings;
  target: PodRef;
  overview: PodOverview;
  workloadKey: string;
  container: string;
  tick: number;
  requestConsent: (then: () => void) => void;
}) {
  const workers = useWorkers();
  const watch = workers.watchOf(workloadKey);
  const [chosen, setChosen] = useState<MetricSource | null>(
    watch?.metrics ? toSource(watch.metrics) : null,
  );
  const [readCount, setReadCount] = useState(0);
  const [port, setPort] = useState('');
  const [path, setPath] = useState('/metrics');
  const [portNote, setPortNote] = useState('');
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [roles, setRoles] = useState<Partial<Record<RoleName, string>>>(
    watch?.metrics?.roles ?? {},
  );
  const [minutes, setMinutes] = useState(String(watch?.minutes ?? DEFAULT_MINUTES));
  const [repeatProbe, setRepeatProbe] = useState(Boolean(watch?.probe));
  const pod = { namespace: target.namespace, pod: target.name };
  const metricsCall = (metrics: object) =>
    call<MetricsRead>('kube_metrics', { id: connectionId, kube, target: { ...metrics, ...pod } });

  const podKey = `${target.namespace}/${target.name}`;
  const discovery = useKubeRead(() => discover(metricsCall), `${podKey}/${tick}`);
  const checked = discovery.data?.checked ?? null;
  const listNote = discovery.error || (discovery.data?.note ?? '');
  const found = checked?.find((item) => item.count !== null)?.candidate;
  const source = chosen ?? (found ? toSource(found) : null);
  const listing = useKubeRead(
    () => (source ? readListing(metricsCall, source) : Promise.resolve(null)),
    `${podKey}/${source?.port}${source?.path}${source?.https}/${tick}/${readCount}`,
  );
  const series = listing.data?.rows ?? null;
  const total = listing.data?.total ?? 0;
  const readNote = portNote || listing.error || (listing.data?.note ?? '');
  const reading = source !== null && listing.loading;

  const read = (next: MetricSource) => {
    setPortNote('');
    setChosen(toSource(next));
    setReadCount((count) => count + 1);
  };

  const pins = workers.pinsOf(workloadKey);
  const shown = useMemo(
    () => (series ? shownMetricRows(series, query, pins) : null),
    [series, query, pins],
  );

  const openMenu = (row: MetricRow, at: { x: number; y: number }) =>
    setMenu({
      at,
      items: [
        ...roleNames.map((role) => ({
          label: tr('kube.podMetricsView.setTo', { value1: roleLabels[role] }),
          run: () => setRoles((now) => ({ ...now, [role]: row.selector })),
        })),
        {
          label: pins.includes(row.selector)
            ? tr('kube.podMetricsView.unpin')
            : tr('kube.podMetricsView.pinToTop'),
          separated: true,
          run: () => workers.togglePin(workloadKey, row.selector),
        },
      ],
    });

  const submitManual = (event: FormEvent) => {
    event.preventDefault();
    const number = parsePort(port);
    if (number === null) {
      setPortNote(tr('kube.podMetricsView.pleaseCheckThePortNumber'));
      return;
    }
    read({ port: number, path: path.trim(), https: false });
  };

  const owner = ownerOf(overview);
  const parsedMinutes = Number(minutes);
  const minutesValid =
    Number.isInteger(parsedMinutes) && parsedMinutes >= MIN_MINUTES && parsedMinutes <= MAX_MINUTES;
  const complete = source && roleNames.every((role) => roles[role]);
  const canWatch = owner && minutesValid && (complete || repeatProbe);

  const startWatch = () => {
    if (!owner || !minutesValid) return;
    const metrics =
      complete && source
        ? {
            ...source,
            roles: {
              busy: roles.busy ?? '',
              total: roles.total ?? '',
              completed: roles.completed ?? '',
            },
          }
        : null;
    const apply = () =>
      workers.setWatch({
        key: workloadKey,
        namespace: target.namespace,
        kind: owner.kind,
        name: owner.name,
        minutes: parsedMinutes,
        metrics,
        probe: repeatProbe && container ? { container } : null,
      });
    if (repeatProbe) requestConsent(apply);
    else apply();
  };

  return (
    <>
      <RuntimePanel
        label={tr('kube.podMetricsView.appMetrics')}
        tools={
          shown && (
            <span className="kube-rt-at">
              {richText('kube.podMetricsView.totalItems', { total })}
            </span>
          )
        }
      >
        {checked === null && !listNote && (
          <p className="kube-rt-note">{tr('kube.podMetricsView.checkingCandidateMetrics')}</p>
        )}
        {listNote && <p className="kube-rt-note">{listNote}</p>}
        {checked?.length === 0 && !listNote && (
          <p className="kube-rt-note">{tr('kube.podMetricsView.noDeclaredPortPleaseEnter')}</p>
        )}
        {checked && checked.length > 0 && (
          <ul className="kube-rt-sources" aria-label={tr('kube.podMetricsView.metricCandidates')}>
            {checked.map(({ candidate, note, count }) => {
              const label = candidateLabel(candidate);
              return (
                <li key={label}>
                  <button
                    aria-pressed={sameSource(source, candidate)}
                    disabled={count === null}
                    onClick={() => read(candidate)}
                  >
                    <b>{label}</b>
                    <span>
                      {count !== null
                        ? tr('kube.podMetricsView.metrics', { count })
                        : note || tr('kube.podMetricsView.verifying')}
                    </span>
                    {candidate.annotated && <small>annotation</small>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <form className="kube-rt-form" onSubmit={submitManual}>
          <span className="kube-rt-label">{tr('kube.podMetricsView.enterManually')}</span>
          <input
            className="port"
            aria-label={tr('kube.podMetricsView.metricPort')}
            inputMode="numeric"
            placeholder={tr('common.port')}
            value={port}
            onChange={(event) => setPort(event.target.value)}
          />
          <input
            className="path"
            aria-label={tr('kube.podMetricsView.metricPath')}
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
          <button type="submit" disabled={reading}>
            {tr('kube.podMetricsView.read')}
          </button>
        </form>
        {reading && <p className="kube-rt-note">{tr('kube.podMetricsView.readingMetrics')}</p>}
        {readNote && (
          <p className="kube-rt-note" role="status">
            {readNote}
          </p>
        )}
        {shown && (
          <>
            <input
              className="kube-rt-filter"
              type="search"
              aria-label={tr('kube.podMetricsView.metricFilter')}
              placeholder={tr('kube.podMetricsView.filterBlankIsAndWord')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <ul className="kube-rt-series" aria-label={tr('kube.podMetricsView.metricsList')}>
              {shown.rows.map((row) => (
                <li key={row.selector}>
                  <button
                    title={row.selector}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      openMenu(row, { x: event.clientX, y: event.clientY });
                    }}
                    onKeyDown={(event) => {
                      if (!isMenuKey(event)) return;
                      event.preventDefault();
                      openMenu(row, anchorBelow(event.currentTarget));
                    }}
                  >
                    <span>
                      {pins.includes(row.selector) && '★ '}
                      {row.name}
                      {row.labels && <small>{`{${row.labels}}`}</small>}
                      {row.series > 1 && (
                        <small>
                          {richText('kube.podMetricsView.sumItems', { series: row.series })}
                        </small>
                      )}
                    </span>
                    <span>{formatMetric(row.value)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {shown.more > 0 && (
              <p className="kube-rt-note">
                {richText('kube.podMetricsView.outsideOfItemsAreFiltered', { more: shown.more })}
              </p>
            )}
            <p className="kube-rt-note">{tr('kube.podMetricsView.rightClickToSetStatus')}</p>
          </>
        )}
      </RuntimePanel>
      <RuntimePanel label={tr('kube.podMetricsView.workerMonitoring')}>
        {!owner && (
          <p className="kube-rt-note">{tr('kube.podMetricsView.onlyPodsBelongingToWorkloads')}</p>
        )}
        {owner && (
          <>
            <dl className="kube-rt-roles">
              {roleNames.map((role) => (
                <div key={role}>
                  <dt>{roleLabels[role]}</dt>
                  <dd className={roles[role] ? undefined : 'unset'}>
                    {roles[role] ?? tr('kube.podMetricsView.notSpecified')}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="kube-rt-note">{tr('kube.podMetricsView.whenActiveTotalOrCompleted')}</p>
            <div className="kube-rt-form">
              <label className="kube-rt-check">
                {tr('kube.podMetricsView.base')}
                <input
                  className="minutes"
                  aria-label={tr('kube.podMetricsView.healthCheckIntervalMinutes')}
                  type="number"
                  min={MIN_MINUTES}
                  max={MAX_MINUTES}
                  value={minutes}
                  onChange={(event) => setMinutes(event.target.value)}
                />
                {tr('kube.podMetricsView.minutes')}
              </label>
              <label className="kube-rt-check">
                <input
                  type="checkbox"
                  checked={repeatProbe}
                  onChange={(event) => setRepeatProbe(event.target.checked)}
                />
                {tr('kube.podMetricsView.probesRunEvery30Seconds')}
              </label>
            </div>
            <div className="kube-rt-form">
              <button className="primary" disabled={!canWatch} onClick={startWatch}>
                {watch
                  ? tr('kube.podMetricsView.saveMonitoringSettings')
                  : tr('kube.podMetricsView.enableWorkerMonitoring')}
              </button>
              {watch && (
                <button onClick={() => workers.removeWatch(workloadKey)}>
                  {tr('kube.podMetricsView.disableMonitoring')}
                </button>
              )}
            </div>
          </>
        )}
      </RuntimePanel>
      {menu && (
        <ContextMenu
          label={tr('kube.podMetricsView.metricsMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </>
  );
}
