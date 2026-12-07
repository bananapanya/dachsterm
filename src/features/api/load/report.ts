import { tr } from '../../../lib/i18n';
import { averageRps, number, pct, rate, type Event, type Metric, type RecordData } from './model';

export const latencies = ['mean', 'p50', 'p75', 'p90', 'p95', 'p99', 'p999', 'max'] as const;
export const columns = [
  'count',
  'errors',
  'mean',
  'p50',
  'p75',
  'p90',
  'p95',
  'p99',
  'p999',
  'max',
  'rawP95',
  'sentBytes',
  'bytes',
] as const;
export const headings = () => [
  tr('api.load.count'),
  tr('api.load.errors'),
  tr('api.load.mean'),
  'p50',
  'p75',
  'p90',
  'p95',
  'p99',
  'p99.9',
  tr('api.load.max'),
  tr('api.load.rawP95'),
  tr('api.load.sent'),
  tr('api.load.received'),
];
export function metricRows(last: Event): [string, Metric][] {
  return [[tr('api.load.all'), last.total], ...Object.entries(last.requests)];
}
export function delta(value: number, reference: number) {
  return reference > 0 ? (value / reference - 1) * 100 : null;
}
const safe = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const csv = (row: unknown[]) =>
  row
    .map(
      (v) =>
        '"' +
        (typeof v === 'string' && /^[\s]*[=+@\-\t\r]/.test(v) ? "'" : '') +
        String(v ?? '').replaceAll('"', '""') +
        '"',
    )
    .join(',');
function plot(points: [number, number][]) {
  const maxX = points.at(-1)?.[0] || 1,
    maxY = points.reduce((max, [, v]) => Math.max(max, v), 1);
  return (
    '<svg viewBox="0 0 640 100" role="img"><polyline fill="none" stroke="currentColor" stroke-width="1.5" points="' +
    points
      .map(([x, y]) => numberCoord((640 * x) / maxX) + ',' + numberCoord(99 - (97 * y) / maxY))
      .join(' ') +
    '"/></svg>'
  );
}
export function verdict(e: Event) {
  if (e.phase === 'failed' || e.limit || e.criteria?.some((c) => c.passed === false))
    return tr('api.load.fail');
  if (e.phase === 'finished' && e.criteria?.length)
    return tr(
      e.criteria.every((c) => c.passed === true) ? 'api.load.pass' : 'api.load.insufficient',
    );
  return tr(('api.load.' + e.phase) as 'api.load.finished');
}
function numberCoord(v: number) {
  return Number.isFinite(v) ? v.toFixed(2) : '0';
}
export function exportReport(data: RecordData, kind: 'json' | 'csv' | 'html') {
  if (kind === 'json') return JSON.stringify(data, null, 2);
  const { summary, events } = data,
    { final } = summary;
  const header = [tr('api.load.flow'), ...headings()],
    rows = metricRows(final).map(([name, m]) => [name, ...columns.map((k) => m[k])]);
  const times = [
    tr('api.load.seconds'),
    tr('api.load.target'),
    tr('api.load.active'),
    ...headings(),
  ];
  const series = events.map((e) => [
    e.elapsed,
    e.target,
    e.active,
    ...columns.map((k) => e.interval[k]),
  ]);
  if (kind === 'csv')
    return '\uFEFF' + [header, ...rows, [], times, ...series].map(csv).join('\r\n');
  const table = (h: unknown[], r: unknown[][]) =>
    '<table><thead><tr>' +
    h.map((s) => '<th>' + safe(s) + '</th>').join('') +
    '</tr></thead><tbody>' +
    r
      .map((row) => '<tr>' + row.map((s) => '<td>' + safe(s) + '</td>').join('') + '</tr>')
      .join('') +
    '</tbody></table>';
  const title = safe(summary.name),
    date = safe(new Date(summary.started).toLocaleString());
  return (
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    title +
    '</title><style>body{font:16px system-ui;max-width:82rem;margin:2rem auto;padding:1rem}table{border-collapse:collapse}td,th{padding:.4em;border:1px solid currentColor;text-align:start}pre{white-space:pre-wrap;overflow-wrap:anywhere}svg{width:100%;max-height:12rem}</style><h1>' +
    title +
    '</h1><p>' +
    date +
    ' · DachsTerm ' +
    safe(summary.version) +
    ' · ' +
    safe(verdict(final)) +
    ' · ' +
    safe(tr('api.load.scope')) +
    '</p><p>' +
    safe(
      tr('api.load.headline', {
        count: final.total.count,
        rate: number(averageRps(final.total.count, final.elapsed, summary.spec.warmupSeconds)),
        error: number(pct(final.total)),
      }),
    ) +
    '</p><h2>p95 (ms)</h2>' +
    plot(events.map((e) => [e.elapsed, e.interval.p95])) +
    '<h2>RPS</h2>' +
    plot(
      events.map((e, i) => [
        e.elapsed,
        rate(e.interval.count, e.elapsed - (events[i - 1]?.elapsed ?? 0) || 1),
      ]),
    ) +
    '<h2>' +
    safe(tr('api.load.criteria')) +
    '</h2>' +
    table(
      [tr('api.load.metrics'), tr('api.mock.expected'), tr('api.load.criteria')],
      (final.criteria ?? []).map((v, i) => [
        summary.spec.criteria?.[i]?.metric ?? i + 1,
        v.actual,
        tr(
          v.passed == null ? 'api.load.insufficient' : v.passed ? 'api.load.pass' : 'api.load.fail',
        ),
      ]),
    ) +
    '<h2>' +
    safe(tr('api.load.limit')) +
    '</h2>' +
    table(
      [tr('api.load.target'), 'RPS', 'p95 ms', tr('api.load.criteria')],
      (final.capacity ?? []).map((v) => [
        v.target,
        v.rps,
        v.p95,
        tr(
          v.passed == null ? 'api.load.insufficient' : v.passed ? 'api.load.pass' : 'api.load.fail',
        ),
      ]),
    ) +
    '<h2>' +
    safe(tr('api.load.metrics')) +
    '</h2>' +
    table(header, rows) +
    '<h2>' +
    safe(tr('api.load.rawTimes')) +
    '</h2>' +
    table(
      [tr('api.load.flow'), ...latencies],
      metricRows(final).map(([name, m]) => [name, ...latencies.map((k) => m.raw?.[k] ?? '')]),
    ) +
    '<h2>' +
    safe(tr('api.load.distribution')) +
    '</h2>' +
    table(['ms', tr('api.load.count')], final.total.histogram) +
    '<h2>' +
    safe(tr('api.load.errors')) +
    '</h2>' +
    table(['HTTP', tr('api.load.count')], Object.entries(final.total.statuses)) +
    table([tr('api.load.errors'), tr('api.load.count')], Object.entries(final.total.errorTypes)) +
    (final.errorSamples
      ? '<pre>' + safe(JSON.stringify(final.errorSamples, null, 2)) + '</pre>'
      : '') +
    '<h2>' +
    safe(tr('api.load.settings')) +
    '</h2><pre>' +
    safe(JSON.stringify(summary.spec, null, 2)) +
    '</pre>'
  );
}
