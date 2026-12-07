import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { query, number, type History, type RecordData, type Spec, type Summary } from './model';
import { columns, delta, exportReport, headings, metricRows, verdict } from './report';
import { RunComparison } from './RunComparison';
import { errorRate, latency, signed, throughput, valueWithUnit } from './runHistoryMetrics';
import './loadResults.css';

export function Results({
  root,
  name,
  latest,
  restore,
  restoreDisabled,
  openDashboard,
  selection,
  onSelectionChange,
}: {
  root: string;
  name: string;
  latest: string | null;
  restore: (v: Spec) => void;
  restoreDisabled?: boolean;
  openDashboard: (records: RecordData[]) => void;
  selection?: string[];
  onSelectionChange?: (ids: string[]) => void;
}) {
  const t = useTranslation(),
    locale = useLocale();
  const [history, setHistory] = useState<History | null>(null);
  const [localSelection, setLocalSelection] = useState<string[] | undefined>(selection);
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const operation = useRef(0);
  const detailHeading = useId();
  useEffect(() => {
    let active = true;
    void query<History>(root, 'history', { name }).then(
      (h) => {
        if (active) {
          setHistory(h);
          fail('');
        }
      },
      (e) => active && fail(errorText(e)),
    );
    return () => {
      active = false;
    };
  }, [root, name, latest, refresh]);
  useEffect(
    () => () => {
      operation.current++;
    },
    [root, name],
  );

  const items = useMemo(
    () =>
      [...(history?.items ?? [])].sort((a, b) => b.started - a.started || a.id.localeCompare(b.id)),
    [history],
  );
  const ordinals = useMemo(() => new Map(items.map((s, i) => [s.id, items.length - i])), [items]);
  const date = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' }),
    [locale],
  );
  const runName = (s: Summary) => t('api.load.runNumber', { n: ordinals.get(s.id) ?? '' });
  const wanted = onSelectionChange ? selection : localSelection;
  const available = (wanted ?? [])
    .flatMap((id) => items.find((s) => s.id === id) ?? [])
    .slice(0, 3);
  const latestItem = items.find((s) => s.id === latest) ?? items[0];
  const selected =
    !available.length && wanted?.length !== 0 && latestItem ? [latestItem] : available;
  const first = selected[0],
    base = items.find((s) => s.id === history?.baseline);
  const ids = selected.map((s) => s.id);

  function choose(next: string[]) {
    operation.current++;
    setBusy(false);
    fail('');
    if (onSelectionChange) onSelectionChange(next);
    else setLocalSelection(next);
  }

  async function act(fn: (current: () => boolean) => Promise<void>) {
    if (busy) return;
    const ticket = ++operation.current;
    const current = () => ticket === operation.current;
    setBusy(true);
    fail('');
    try {
      await fn(current);
    } catch (error) {
      if (current()) fail(errorText(error));
    } finally {
      if (current()) setBusy(false);
    }
  }

  function showDashboard() {
    void act(async (current) => {
      const records = await Promise.all(ids.map((id) => query<RecordData>(root, 'result', { id })));
      if (current()) openDashboard(records);
    });
  }
  return (
    <section className="api-load-results">
      <div className="api-load-report-heading">
        <h3>{t('api.load.history')}</h3>
        {!!items.length && (
          <span className="api-load-note">
            {t('api.load.compareSelection', { count: selected.length })}
          </span>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!history && !error && (
        <p role="status" className="api-load-note">
          {t('api.load.readingResults')}
        </p>
      )}
      {history && !items.length && (
        <div className="api-load-empty-history">
          <strong>{t('api.load.empty')}</strong>
          <p>{t('api.load.historyHint')}</p>
        </div>
      )}
      {!!items.length && (
        <div className="api-load-history-list">
          <table aria-label={t('api.load.history')}>
            <thead>
              <tr>
                <th scope="col">{t('api.load.started')}</th>
                <th scope="col">{t('api.load.runStatus')}</th>
                <th scope="col">{t('api.load.count')}</th>
                <th scope="col">{t('api.measure.failures')}</th>
                <th scope="col">p95</th>
                <th scope="col" className="api-load-optional-column">
                  {t('api.measure.elapsed')}
                </th>
                <th scope="col" className="api-load-optional-column">
                  {t('api.load.averageRps')}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((s) => {
                const selected = ids.includes(s.id);
                const time = date.format(s.started);
                const average = throughput(s);
                return (
                  <tr key={s.id} data-selected={selected || undefined}>
                    <th scope="row">
                      <label className="api-load-run-identity">
                        <input
                          type="checkbox"
                          aria-label={[runName(s), time, s.spec.mock].join(' · ')}
                          checked={selected}
                          disabled={ids.length >= 3 && !selected}
                          onChange={() =>
                            choose(selected ? ids.filter((id) => id !== s.id) : [...ids, s.id])
                          }
                        />
                        <span>
                          <strong>{runName(s)}</strong>
                          <time dateTime={new Date(s.started).toISOString()}>{time}</time>
                          <small>{s.spec.mock}</small>
                        </span>
                      </label>
                    </th>
                    <td>
                      {verdict(s.final)}
                      {s.id === base?.id && <small>{t('api.load.baseline')}</small>}
                    </td>
                    <td>{number(s.final.total.count)}</td>
                    <td>{valueWithUnit(errorRate(s), '%')}</td>
                    <td>{valueWithUnit(latency(s, 'p95'), ' ms')}</td>
                    <td className="api-load-optional-column">{number(s.final.elapsed)} s</td>
                    <td className="api-load-optional-column">{valueWithUnit(average, ' RPS')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!!items.length && !first && (
        <p className="api-load-note">{t('api.load.selectForResults')}</p>
      )}
      {first && (
        <>
          <div className="api-load-history-actions">
            <button disabled={busy} onClick={showDashboard}>
              {t(selected.length > 1 ? 'api.load.compareDashboard' : 'api.load.openDashboard')}
            </button>
            {base && !ids.includes(base.id) && (
              <button onClick={() => choose([first.id, base.id])}>{t('api.load.compare')}</button>
            )}
            {busy && (
              <span role="status" className="api-load-note">
                {t('api.load.loadingRun')}
              </span>
            )}
          </div>
          {selected.length > 1 && (
            <RunComparison selected={selected} reference={base ?? first} runName={runName} />
          )}
          <section className="api-load-selected-run" aria-labelledby={detailHeading}>
            <div className="api-load-report-heading api-load-selected-heading">
              <h3 id={detailHeading}>{t('api.load.runDetails', { run: runName(first) })}</h3>
              <span className="api-load-note">
                {date.format(first.started)} · {first.spec.mock}
              </span>
            </div>
            <div className="api-load-history-actions">
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await query(root, 'baseline', {
                      name,
                      id: base?.id === first.id ? null : first.id,
                    });
                    reload((v) => v + 1);
                  })
                }
              >
                {t(base?.id === first.id ? 'api.load.removeBaseline' : 'api.load.setBaseline')}
              </button>
              <button disabled={restoreDisabled} onClick={() => restore(first.spec)}>
                {t('api.load.restore')}
              </button>
            </div>
            <div className="api-load-summary-meta">
              <span>
                {t('api.measure.elapsed')} <b>{number(first.final.elapsed)} s</b>
              </span>
              <span>
                {t('api.load.averageRps')} <b>{valueWithUnit(throughput(first), ' RPS')}</b>
              </span>
              {base && first.id !== base.id && (
                <span>
                  {t('api.load.p95Baseline', {
                    run: runName(base),
                    change: signed(
                      first.final.total.count && base.final.total.count
                        ? delta(first.final.total.p95, base.final.total.p95)
                        : null,
                      '%',
                    ),
                  })}
                </span>
              )}
            </div>
            {selected.length === 1 && (
              <div
                className="api-load-table api-load-run-metrics"
                tabIndex={0}
                role="region"
                aria-label={t('api.load.metrics')}
              >
                <table aria-label={t('api.load.metrics')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('api.load.flow')}</th>
                      {headings().map((h) => (
                        <th scope="col" key={h}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {metricRows(first.final).map(([label, m], i) => (
                      <tr key={i}>
                        <th scope="row">{label}</th>
                        {columns.map((k) => (
                          <td key={k}>{number(m[k])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <details className="api-load-export">
              <summary>{t('api.runner.export')}</summary>
              <div className="api-load-row">
                {first.final.rawSamples?.enabled && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await call('api_load_samples_export', { root, id: first.id });
                      })
                    }
                  >
                    {t('api.load.rawCsv')}
                  </button>
                )}
                {(['html', 'csv', 'json'] as const).map((format) => (
                  <button
                    key={format}
                    disabled={busy}
                    onClick={() =>
                      void act(async (current) => {
                        const record = await query<RecordData>(root, 'result', { id: first.id });
                        if (current())
                          await call('api_load_export', {
                            format,
                            text: exportReport(record, format),
                          });
                      })
                    }
                  >
                    {format.toUpperCase()}
                  </button>
                ))}
              </div>
            </details>
            <details>
              <summary>{t('api.load.settings')}</summary>
              <pre>{JSON.stringify(first.spec, null, 2)}</pre>
            </details>
          </section>
        </>
      )}
    </section>
  );
}
