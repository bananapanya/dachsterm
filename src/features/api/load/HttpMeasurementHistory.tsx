import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import {
  historyRps,
  readMeasurementRun,
  type HttpMeasurementHistoryItem,
} from './measurementHistory';
import type { ServerRun } from './serverRun';
import './measurementHistory.css';

type Item = HttpMeasurementHistoryItem;
const baselineKey = 'dachsterm.api.measurement.baseline';
export const measurementFinished = 'dachsterm-measurement-finished';
const errorRate = (s: Item) => (s.completed ? (s.errors * 100) / s.completed : null);
const states = {
  complete: 'api.load.finished',
  stopped: 'api.load.stopped',
  deadline: 'api.measure.timeLimit',
  failed: 'api.load.failed',
} as const;
const metrics = [
  { label: 'api.load.count', read: (s: Item) => s.completed, unit: '', change: 'count' },
  {
    label: 'api.measure.elapsed',
    read: (s: Item) => s.elapsedMs / 1000,
    unit: ' s',
    change: 'duration',
  },
  { label: 'api.load.averageRps', read: historyRps, unit: ' RPS', change: 'relative' },
  { label: 'api.measure.failures', read: errorRate, unit: '%', change: 'points' },
  { label: 'api.measure.latencyP95', read: (s: Item) => s.p95, unit: ' ms', change: 'relative' },
] as const;

export function HttpMeasurementHistory({
  active,
  open,
}: {
  active: boolean;
  open: (records: ServerRun[]) => void;
}) {
  const t = useTranslation(),
    locale = useLocale();
  const [items, setItems] = useState<Item[] | null>(null);
  const [selection, choose] = useState<string[] | null>(null);
  const chosen = selection ?? [];
  const [baseline, setBaseline] = useState(() => localStorage.getItem(baselineKey));
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const current = useRef({ sequence: 0 });
  useEffect(() => {
    if (!active) return;
    let generation = 0;
    const operations = current.current;
    const entering = operations.sequence;
    const reload = () => {
      const request = ++generation;
      void call<Item[]>('api_measure_history').then(
        (rows) => {
          if (request !== generation) return;
          if (operations.sequence === entering) setBusy(false);
          fail('');
          setItems(rows);
          choose((old) => {
            const existing = (old ?? []).filter((id) => rows.some((row) => row.id === id));
            if (existing.length || old?.length === 0) return existing;
            return rows.length ? [rows[0].id] : null;
          });
          setBaseline(localStorage.getItem(baselineKey));
        },
        (e) => {
          if (request !== generation) return;
          if (operations.sequence === entering) setBusy(false);
          fail(errorText(e));
        },
      );
    };
    reload();
    window.addEventListener(measurementFinished, reload);
    return () => {
      generation++;
      operations.sequence++;
      window.removeEventListener(measurementFinished, reload);
    };
  }, [active]);
  const selected = chosen.flatMap((id) => items?.find((s) => s.id === id) ?? []);
  const primary = selected[0],
    base = items?.find((s) => s.id === baseline),
    reference = base ?? primary;
  const date = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' }),
    [locale],
  );
  const number = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
    [locale],
  );
  const display = (x: number | null, unit = '') => (x === null ? '—' : number.format(x) + unit);
  const runName = (s: Item) =>
    t('api.load.runNumber', { n: (items?.length ?? 0) - (items?.indexOf(s) ?? 0) });
  const setChosen = (ids: string[]) => {
    current.current.sequence++;
    setBusy(false);
    fail('');
    choose(ids);
  };
  const toggleBaseline = () => {
    if (!primary) return;
    const id = baseline === primary.id ? null : primary.id;
    if (id) localStorage.setItem(baselineKey, id);
    else localStorage.removeItem(baselineKey);
    setBaseline(id);
  };
  async function show() {
    if (!selected.length || busy) return;
    const ticket = ++current.current.sequence;
    setBusy(true);
    fail('');
    try {
      const runs = await Promise.all(selected.map((s) => readMeasurementRun(s.id)));
      if (ticket === current.current.sequence) open(runs);
    } catch (e) {
      if (ticket === current.current.sequence) fail(errorText(e));
    } finally {
      if (ticket === current.current.sequence) setBusy(false);
    }
  }
  return (
    <section className="api-measure-history">
      <header>
        <h3>{t('api.load.history')}</h3>
        {!!items?.length && (
          <span>{t('api.load.compareSelection', { count: selected.length })}</span>
        )}
      </header>
      {error && <p role="alert">{error}</p>}
      {!items && !error && <p role="status">{t('api.load.readingResults')}</p>}
      {items?.length === 0 && <p>{t('api.load.empty')}</p>}
      {!!items?.length && (
        <>
          <div
            className="api-measure-history-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('api.load.history')}
          >
            <table aria-label={t('api.load.history')}>
              <thead>
                <tr>
                  <th scope="col">{t('api.load.started')}</th>
                  <th scope="col">{t('api.load.runStatus')}</th>
                  <th scope="col">{t('api.load.count')}</th>
                  <th scope="col">{t('api.measure.failures')}</th>
                  <th scope="col">p95</th>
                  <th scope="col">{t('api.load.averageRps')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr key={s.id} data-selected={chosen.includes(s.id) || undefined}>
                    <th scope="row">
                      <label>
                        <input
                          type="checkbox"
                          checked={chosen.includes(s.id)}
                          disabled={!chosen.includes(s.id) && selected.length >= 3}
                          aria-label={[runName(s), date.format(s.started), s.method, s.url].join(
                            ' · ',
                          )}
                          onChange={() =>
                            setChosen(
                              chosen.includes(s.id)
                                ? chosen.filter((id) => id !== s.id)
                                : [...chosen, s.id],
                            )
                          }
                        />
                        <span>
                          <strong>{runName(s)}</strong>{' '}
                          <time dateTime={new Date(s.started).toISOString()}>
                            {date.format(s.started)}
                          </time>
                          <small>
                            {s.method} {s.url}
                          </small>
                        </span>
                      </label>
                    </th>
                    <td>
                      {t(states[s.phase])}
                      {s.id === baseline && <small>{t('api.load.baseline')}</small>}
                    </td>
                    <td>
                      {display(s.completed)} / {display(s.count)}
                    </td>
                    <td>{display(errorRate(s), '%')}</td>
                    <td>{display(s.p95, ' ms')}</td>
                    <td>{display(historyRps(s), ' RPS')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!primary && <p>{t('api.load.selectForResults')}</p>}
          {primary && (
            <div className="api-measure-history-actions">
              <button type="button" onClick={() => void show()} disabled={busy}>
                {t(selected.length > 1 ? 'api.load.compareDashboard' : 'api.load.openDashboard')}
              </button>
              <button type="button" onClick={toggleBaseline}>
                {t(primary.id === baseline ? 'api.load.removeBaseline' : 'api.load.setBaseline')}
              </button>
              {base && !chosen.includes(base.id) && (
                <button type="button" onClick={() => setChosen([primary.id, base.id])}>
                  {t('api.load.compare')}
                </button>
              )}
              {busy && <span role="status">{t('api.load.loadingRun')}</span>}
            </div>
          )}
          {selected.length > 1 && reference && (
            <section className="api-measure-deltas">
              <header>
                <h3>{t('api.load.compareTable')}</h3>
                <span>{t('api.load.compareReference', { run: runName(reference) })}</span>
              </header>
              <div
                className="api-measure-history-scroll"
                tabIndex={0}
                role="region"
                aria-label={t('api.load.compareTable')}
              >
                <table aria-label={t('api.load.compareTable')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('api.load.metric')}</th>
                      {selected.map((s) => (
                        <th scope="col" key={s.id}>
                          {runName(s)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {metrics.map((m) => (
                      <tr key={m.label}>
                        <th scope="row">{t(m.label)}</th>
                        {selected.map((s) => {
                          const value = m.read(s),
                            before = m.read(reference);
                          const diff =
                            value === null || before === null
                              ? null
                              : m.change === 'relative'
                                ? before
                                  ? ((value - before) * 100) / before
                                  : null
                                : value - before;
                          const suffix =
                            m.change === 'relative'
                              ? '%'
                              : m.change === 'points'
                                ? ' ' + t('api.load.pointsUnit')
                                : m.unit;
                          return (
                            <td key={s.id}>
                              {display(value, m.unit)}
                              {s.id !== reference.id && (
                                <small>
                                  Δ {diff !== null && diff > 0 ? '+' : ''}
                                  {display(diff, suffix)}
                                </small>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
