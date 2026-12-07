import { Distribution, percentileBound } from './Distribution';
import { Capacity } from './Capacity';
import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number, pointMetric, pct, rate, type Event, type Point, type Metric } from './model';
import { latencies, columns, headings, metricRows } from './report';
import { Observers } from './Observers';
import { TimelineNavigation } from './TimelineNavigation';

type Line = { label: string; values: (number | null)[] };
function graph(
  series: Line[],
  xs: number[],
  cursor: number,
  onMove: (i: number) => void,
  onRange: (from: number, to: number) => void,
) {
  return <Graph series={series} xs={xs} cursor={cursor} move={onMove} range={onRange} />;
}
function Graph({
  series,
  xs,
  cursor,
  move,
  range,
}: {
  series: Line[];
  xs: number[];
  cursor: number;
  move: (n: number) => void;
  range: (a: number, b: number) => void;
}) {
  const [start, setStart] = useState<number | null>(null);
  const max = series.reduce((v, s) => s.values.reduce<number>((a, b) => Math.max(a, b ?? 0), v), 1);
  const last = xs.at(-1) || 1,
    step = Math.max(1, Math.ceil(xs.length / 520));
  const position = (x: number, w: number) => {
    const at = Math.max(0, Math.min(1, x / w)) * last;
    const i = xs.findIndex((v) => v >= at);
    return i < 0 ? xs.length - 1 : i;
  };
  return (
    <figure>
      <figcaption>
        {series.map((s, i) => (
          <span key={s.label} style={{ color: 'var(--chart-series-' + (i % 4) + ')' }}>
            {s.label} {number(s.values[cursor])}{' '}
          </span>
        ))}{' '}
        · {number(xs[cursor])} s
      </figcaption>
      <svg
        role="img"
        aria-label={series.map((s) => s.label).join(', ')}
        viewBox="0 0 400 60"
        preserveAspectRatio="none"
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setStart(position(e.clientX - r.left, r.width));
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          move(position(e.clientX - r.left, r.width));
        }}
        onPointerUp={(e) => {
          const r = e.currentTarget.getBoundingClientRect(),
            end = position(e.clientX - r.left, r.width);
          if (start != null && start !== end) range(Math.min(start, end), Math.max(start, end));
          setStart(null);
        }}
      >
        {series.map((s, index) => {
          let drawing = false;
          const path: string[] = [];
          s.values.forEach((y, i) => {
            if (y == null) {
              drawing = false;
              return;
            }
            if (i % step !== 0 && i !== xs.length - 1) return;
            path.push(
              (drawing ? 'L' : 'M') +
                ((400 * xs[i]) / last).toFixed(2) +
                ' ' +
                (58 - (56 * y) / max).toFixed(2),
            );
            drawing = true;
          });
          return (
            <path
              key={s.label}
              fill="none"
              stroke={'var(--chart-series-' + (index % 4) + ')'}
              vectorEffect="non-scaling-stroke"
              d={path.join(' ')}
            />
          );
        })}
        {cursor >= 0 && (
          <line
            x1={(400 * xs[cursor]) / last}
            x2={(400 * xs[cursor]) / last}
            y1="0"
            y2="60"
            stroke="var(--chart-grid)"
          />
        )}
      </svg>
    </figure>
  );
}
export function Dashboard({
  points,
  last,
  comparisons = [],
}: {
  points: Point[];
  last: Event;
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
  const chart = (lines: Line[]) => graph(lines, x, cursor, setHover, (a, b) => setRange([a, b]));
  const table = metricRows(last),
    m = (request ? last.requests[request] : last.total) ?? last.total;
  const selected = range ? points.slice(range[0], range[1] + 1) : [];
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
      <p>
        {t('api.load.headline', {
          count: last.total.count,
          rate: number(rate(last.interval.count, seconds(Math.max(0, points.length - 1)))),
          error: number(pct(last.total)),
        })}{' '}
        · p95 {number(m.p95)} ms · p99 {number(m.p99)} ms
      </p>
      <label>
        {t('api.load.flow')}{' '}
        <select value={request} onChange={(e) => choose(e.target.value)}>
          <option value="">{t('api.load.all')}</option>
          {Object.keys(last.requests).map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      {points.length > 0 && (
        <TimelineNavigation seconds={x} cursor={cursor} move={setHover} select={setRange} />
      )}
      {points.length > 0 && (
        <div className="api-load-graphs">
          {chart([
            measure('RPS', (v, i) => rate(v.count, seconds(i))),
            { label: t('api.load.active'), values: points.map((p) => p.active) },
          ])}
          {chart([
            measure('p50 ms', (v) => v.p50),
            measure('p95 ms', (v) => v.p95),
            measure('p99 ms', (v) => v.p99),
            ...overlay,
          ])}
          {chart([measure(t('api.load.errors') + ' %', pct)])}
          {chart([
            measure('TX B/s', (v, i) => rate(v.sentBytes, seconds(i))),
            measure('RX B/s', (v, i) => rate(v.bytes, seconds(i))),
          ])}
          {chart([
            { label: 'CPU %', values: points.map((p) => p.generator?.cpu ?? null) },
            { label: t('api.load.missed'), values: points.map((p) => p.missed) },
          ])}
        </div>
      )}
      {(last.missed > 0 || (last.generator?.cpu ?? 0) > 90) && (
        <p role="status">{t('api.load.lowConfidence')}</p>
      )}
      <p>
        {t('api.load.generator')} · CPU {number(last.generator?.cpu)} % ·{' '}
        {number(last.generator?.memory == null ? undefined : last.generator.memory / 1048576)} MiB
      </p>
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
      <p>
        HTTP{' '}
        {Object.entries(m.statuses)
          .map(([k, v]) => k + ' × ' + v)
          .join(' · ')}{' '}
        {Object.entries(m.errorTypes)
          .map(([k, v]) => k + ' × ' + v)
          .join(' · ')}
      </p>
    </section>
  );
}
