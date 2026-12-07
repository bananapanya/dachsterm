import type { Point } from './model';

export function statusSeries(points: Point[], request: string, other: string) {
  const buckets = points.map((p) => {
    if (!request) return p.interval?.statuses;
    if (!p.byRequestInterval) return undefined;
    const metric = p.byRequestInterval[request];
    // A recorded interval omits requests with no completions. Older records can omit the interval itself.
    return metric ? metric.statuses : {};
  });
  const totals = new Map<string, number>();
  for (const bucket of buckets) {
    for (const [code, count] of Object.entries(bucket ?? {})) {
      if (count > 0) totals.set(code, (totals.get(code) ?? 0) + count);
    }
  }
  const codes = [...totals.keys()].sort(
    (a, b) => totals.get(b)! - totals.get(a)! || Number(a) - Number(b),
  );
  const visible = codes.length > 4 ? codes.slice(0, 3) : codes;
  const series = visible.map((code) => ({
    label: 'HTTP ' + code,
    values: buckets.map((b) => (b ? (b[code] ?? 0) : null)),
  }));
  if (codes.length > visible.length) {
    const shown = new Set(visible);
    series.push({
      label: other,
      values: buckets.map((b) =>
        b
          ? Object.entries(b).reduce(
              (total, [code, count]) => total + (shown.has(code) ? 0 : count),
              0,
            )
          : null,
      ),
    });
  }
  return series;
}
