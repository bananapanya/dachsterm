import { useEffect, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { Dashboard } from './Dashboard';
import { query, number, pct, type History, type RecordData, type Spec } from './model';
import { delta, exportReport, verdict } from './report';

export function Results({
  root,
  name,
  latest,
  restore,
}: {
  root: string;
  name: string;
  latest: string | null;
  restore: (v: Spec) => void;
}) {
  const t = useTranslation(),
    [history, setHistory] = useState<History>({ items: [], baseline: null }),
    [ids, choose] = useState<string[]>([]),
    [records, setRecords] = useState<RecordData[]>([]),
    [error, fail] = useState(''),
    [refresh, reload] = useState(0);
  useEffect(() => {
    let active = true;
    void query<History>(root, 'history', { name }).then(
      (h) => {
        if (!active) return;
        setHistory(h);
        choose((old) => {
          const id = latest && h.items.some((s) => s.id === latest) ? latest : h.items[0]?.id;
          return old.length && old.every((k) => h.items.some((s) => s.id === k))
            ? old
            : id
              ? [id]
              : [];
        });
      },
      (e) => active && fail(errorText(e)),
    );
    return () => {
      active = false;
    };
  }, [root, name, latest, refresh]);
  useEffect(() => {
    let active = true;
    Promise.all(ids.map((id) => query<RecordData>(root, 'result', { id }))).then(
      (r) => {
        if (active) {
          setRecords(r);
          fail('');
        }
      },
      (e) => active && fail(errorText(e)),
    );
    return () => {
      active = false;
    };
  }, [root, ids]);
  const first = records[0],
    base = history.items.find((s) => s.id === history.baseline),
    stamp = (v: number) => new Date(v).toLocaleString();
  const withBase = () => {
    if (base && ids[0] && ids[0] !== base.id) choose([ids[0], base.id]);
  };
  return (
    <section>
      <h3>{t('api.load.history')}</h3>
      {error && <p role="alert">{error}</p>}
      {!history.items.length && <p>{t('api.load.empty')}</p>}
      {history.items.map((s) => (
        <label key={s.id} className="api-load-history">
          <input
            type="checkbox"
            checked={ids.includes(s.id)}
            disabled={ids.length >= 3 && !ids.includes(s.id)}
            onChange={(e) =>
              choose(e.target.checked ? [...ids, s.id] : ids.filter((k) => k !== s.id))
            }
          />
          {stamp(s.started)} · {s.spec.mock} · {verdict(s.final)} · p95 {number(s.final.total.p95)}{' '}
          ms {s.id === base?.id ? '★' : ''}
        </label>
      ))}
      {first && (
        <>
          <div className="api-load-row">
            <button
              onClick={() =>
                void query(root, 'baseline', {
                  name,
                  id: base?.id === first.summary.id ? null : first.summary.id,
                }).then(
                  () => reload((v) => v + 1),
                  (e) => fail(errorText(e)),
                )
              }
            >
              {t(
                base?.id === first.summary.id ? 'api.load.removeBaseline' : 'api.load.setBaseline',
              )}
            </button>
            {base && ids[0] !== base.id && (
              <button onClick={withBase}>{t('api.load.compare')}</button>
            )}
            <button onClick={() => restore(first.summary.spec)}>{t('api.load.restore')}</button>
            {first.summary.final.rawSamples?.enabled && (
              <button
                onClick={() =>
                  void call('api_load_samples_export', { root, id: first.summary.id }).catch((e) =>
                    fail(errorText(e)),
                  )
                }
              >
                {t('api.load.rawCsv')}
              </button>
            )}
            {(['html', 'csv', 'json'] as const).map((format) => (
              <button
                key={format}
                onClick={() =>
                  void call('api_load_export', { format, text: exportReport(first, format) }).catch(
                    (e) => fail(errorText(e)),
                  )
                }
              >
                {format.toUpperCase()}
              </button>
            ))}
          </div>
          <table>
            <thead>
              <tr>
                <th>{t('api.load.history')}</th>
                <th>{t('api.load.count')}</th>
                <th>p95 ms</th>
                <th>Δ p95 %</th>
                <th>{t('api.load.errors')} %</th>
              </tr>
            </thead>
            <tbody>
              {records.map(({ summary: s }) => (
                <tr key={s.id}>
                  <th>{stamp(s.started)}</th>
                  <td>{number(s.final.total.count)}</td>
                  <td>{number(s.final.total.p95)}</td>
                  <td>{number(base ? delta(s.final.total.p95, base.final.total.p95) : null)}</td>
                  <td>{number(pct(s.final.total))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {first.summary.timelineTruncated && <p>{t('api.load.truncated')}</p>}
          <Dashboard
            key={first.summary.id}
            points={first.events}
            last={first.summary.final}
            comparisons={records
              .slice(1)
              .map((r) => ({ name: stamp(r.summary.started), points: r.events }))}
          />
          <details>
            <summary>{t('api.load.settings')}</summary>
            <pre>{JSON.stringify(first.summary.spec, null, 2)}</pre>
          </details>
        </>
      )}
    </section>
  );
}
