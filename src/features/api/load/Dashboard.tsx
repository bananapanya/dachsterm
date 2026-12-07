import { Distribution, percentileBound } from './Distribution';
import { Capacity } from './Capacity';
import { useMemo, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import {
  averageRps,
  number,
  pointMetric,
  pct,
  rate,
  type Event,
  type Point,
  type Metric,
} from './model';
import { latencies, columns, headings, metricRows } from './report';
import { Observers } from './Observers';
import { TimelineNavigation } from './TimelineNavigation';
import { statusSeries } from './statusSeries';
import { LoadGraph, type Line } from './LoadGraph';
import './loadResults.css';

export function Dashboard({
  points,
  last,
  comparisons = [],
  warmupSeconds = 0,
}: {
  points: Point[];
  last: Event;
  warmupSeconds?: number;
  comparisons?: { name: string; points: Point[] }[];
}) {
  const t = useTranslation(),
    [request, choose] = useState(''),
    [hover, setHover] = useState<number | null>(null),
    [range, setRange] = useState<[number, number] | null>(null);
  const cursor = Math.min(hover ?? points.length - 1, points.length - 1),
    x = points.map((p) => p.elapsed),
    metrics = points.map((p) => pointMetric(p, request)),
    measure = (label: string, fn: (m: Metric, i: number) => number): Line => ({
      label,
      values: metrics.map((m, i) => (m ? fn(m, i) : null)),
    });
  const seconds = (i: number) => points[i].elapsed - (points[i - 1]?.elapsed ?? 0) || 1;
  const overlay = comparisons.map((c) => {
    let j = 0;
    return {
      label: c.name,
      values: points.map((p) => {
        while (j + 1 < c.points.length && c.points[j + 1].elapsed <= p.elapsed) j++;
        const q = c.points[j];
        return q && Math.abs(q.elapsed - p.elapsed) < 1.5
          ? (pointMetric(q, request)?.p95 ?? null)
          : null;
      }),
    };
  });
  const chart = (lines: Line[], title?: string) => (
    <LoadGraph
      series={lines}
      title={title}
      xs={x}
      cursor={cursor}
      move={setHover}
      range={(a, b) => setRange([a, b])}
    />
  );
  const otherCodes = t('api.load.otherCodes');
  const statuses = useMemo(
    () => statusSeries(points, request, otherCodes),
    [points, request, otherCodes],
  );
  const table = metricRows(last),
    m = (request ? last.requests[request] : last.total) ?? last.total;
  const selected = range ? points.slice(range[0], range[1] + 1) : [];
  const throughput = averageRps(m.count, last.elapsed, warmupSeconds);
  const summary = [
    [t('api.load.count'), number(m.count)],
    [t('api.load.averageRps'), throughput === null ? '—' : number(throughput) + ' RPS'],
    [t('api.measure.failures'), number(pct(m)) + '%'],
    ['p95', t('api.measure.ms', { value: number(m.p95) })],
    ['p99', t('api.measure.ms', { value: number(m.p99) })],
  ];
  const hist = m.histogram ?? [],
    total = hist.reduce((n, [, v]) => n + v, 0);
  let sum = 0;
  const bins = [];
  for (const [upper, count] of hist) {
    sum += count;
    bins.push({ upper, count, cumulative: total ? (100 * sum) / total : 0 });
  }
  return (
    <section className="api-load-dashboard">
      <div className="api-load-report-heading">
        <h3>{t('api.measure.results')}</h3>
        <label className="api-load-request-filter">
          {t('api.load.flow')}{' '}
          <select value={request} onChange={(e) => choose(e.target.value)}>
            <option value="">{t('api.load.all')}</option>
            {Object.keys(last.requests).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <dl className="api-load-kpis">
        {summary.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {points.length > 0 && (
        <TimelineNavigation seconds={x} cursor={cursor} move={setHover} select={setRange} />
      )}
      {points.length > 0 && (
        <>
          <div className="api-load-graphs">
            {chart(
              [
                measure('RPS', (v, i) => rate(v.count, seconds(i))),
                { label: t('api.load.active'), values: points.map((p) => p.active) },
              ],
              t('api.measure.rateTrend'),
            )}
            {chart(
              [
                measure('p50 ms', (v) => v.p50),
                measure('p95 ms', (v) => v.p95),
                measure('p99 ms', (v) => v.p99),
                ...overlay,
              ],
              t('api.load.latencyTrend'),
            )}
            {chart([measure(t('api.load.errors') + ' %', pct)], t('api.measure.failures'))}
            {chart(
              [
                measure('TX B/s', (v, i) => rate(v.sentBytes, seconds(i))),
                measure('RX B/s', (v, i) => rate(v.bytes, seconds(i))),
              ],
              t('api.load.traffic'),
            )}
            {chart(
              [
                { label: 'CPU %', values: points.map((p) => p.generator?.cpu ?? null) },
                { label: t('api.load.missed'), values: points.map((p) => p.missed) },
              ],
              t('api.load.generator'),
            )}
            {statuses.length ? (
              chart(statuses, t('api.load.statusTrend'))
            ) : (
              <figure className="api-load-graph">
                <figcaption>
                  <strong>{t('api.load.statusTrend')}</strong>
                </figcaption>
                <p className="api-load-note">{t('api.load.noStatusCodes')}</p>
              </figure>
            )}
          </div>
          {last.generator && (
            <p className="api-load-note">
              {t('api.load.generator')} · CPU {number(last.generator.cpu)} % ·{' '}
              {number(last.generator.memory / 1048576)} MiB
            </p>
          )}
        </>
      )}
      {!points.length && <p className="api-load-note">{t('api.load.noTimeline')}</p>}
      {(last.missed > 0 || (last.generator?.cpu ?? 0) > 90) && (
        <p role="status">{t('api.load.lowConfidence')}</p>
      )}
      {!!last.criteria?.length && (
        <p>
          {t('api.load.criteria')} ·{' '}
          {last.criteria
            .map(
              (v, i) =>
                i +
                1 +
                ' ' +
                t(
                  v.passed == null
                    ? 'api.load.insufficient'
                    : v.passed
                      ? 'api.load.pass'
                      : 'api.load.fail',
                ) +
                ' (' +
                number(v.actual) +
                ')',
            )
            .join(' · ')}
        </p>
      )}
      {last.errorSamples &&
        Object.entries(last.errorSamples).map(([reason, v]) => (
          <details key={reason}>
            <summary>
              {reason} · {t('api.load.samples')}
            </summary>
            <pre>{JSON.stringify(v, null, 2)}</pre>
          </details>
        ))}
      {!!last.capacity?.length && <Capacity rows={last.capacity} />}
      {last.limit && (
        <p>
          {t('api.load.limitResult', {
            last: number(last.limit.lastPassed),
            target: number(last.limit.target),
            reason: last.limit.reason,
          })}
        </p>
      )}
      {last.message && <p>{last.message}</p>}
      {range && selected.length > 0 && (
        <section className="api-load-range">
          <strong>
            {number(selected[0].elapsed)}–{number(selected.at(-1)!.elapsed)} s
          </strong>{' '}
          <button onClick={() => setRange(null)}>{t('api.load.clearRange')}</button>
          <div className="api-load-table">
            <table>
              <thead>
                <tr>
                  <th>{t('api.load.flow')}</th>
                  <th>{t('api.load.count')}</th>
                  <th>{t('api.load.errors')}</th>
                  <th>{t('api.load.mean')}</th>
                  <th>p95 ≤ ms</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(last.requests).map((k) => {
                  const rows = selected.flatMap((p) => p.byRequestInterval?.[k] ?? []),
                    count = rows.reduce((n, v) => n + v.count, 0);
                  return (
                    <tr key={k}>
                      <th>{k}</th>
                      <td>{count}</td>
                      <td>{rows.reduce((n, v) => n + v.errors, 0)}</td>
                      <td>
                        {number(
                          count ? rows.reduce((n, v) => n + v.count * v.mean, 0) / count : null,
                        )}
                      </td>
                      <td>{number(percentileBound(rows, 0.95))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <div className="api-load-table">
        <table>
          <thead>
            <tr>
              <th>{t('api.load.metrics')}</th>
              {headings().map((v) => (
                <th key={v}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.map(([path, m], i) => (
              <tr key={path}>
                <th>
                  <button onClick={() => choose(i ? path : '')}>{path}</button>
                </th>
                {columns.map((k) => (
                  <td key={k}>{number(m[k])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hist.length > 0 && <Distribution metric={m} />}
      <Observers points={points} cursor={cursor} chart={chart} />
      {m.raw && (
        <details>
          <summary>{t('api.load.rawTimes')}</summary>
          <div className="api-load-table">
            <table>
              <thead>
                <tr>
                  <th>{t('api.load.flow')}</th>
                  {latencies.map((k) => (
                    <th key={k}>{k === 'p999' ? 'p99.9' : k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.map(([name, v]) => (
                  <tr key={name}>
                    <th>{name}</th>
                    {latencies.map((k) => (
                      <td key={k}>{number(v.raw?.[k])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {hist.length > 0 && (
        <details>
          <summary>{t('api.load.distribution')}</summary>
          <table>
            <thead>
              <tr>
                <th>≤ ms</th>
                <th>{t('api.load.count')}</th>
                <th>CDF %</th>
              </tr>
            </thead>
            <tbody>
              {bins.map(({ upper, count, cumulative }) => (
                <tr key={upper}>
                  <td>{number(upper)}</td>
                  <td>{count}</td>
                  <td>{number(cumulative)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {(Object.keys(m.statuses).length > 0 || Object.keys(m.errorTypes).length > 0) && (
        <p className="api-load-note">
          HTTP{' '}
          {Object.entries(m.statuses)
            .map(([k, v]) => k + ' × ' + v)
            .join(' · ')}{' '}
          {Object.entries(m.errorTypes)
            .map(([k, v]) => k + ' × ' + v)
            .join(' · ')}
        </p>
      )}
    </section>
  );
}
