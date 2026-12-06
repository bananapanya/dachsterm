import { useTranslation } from '../../../lib/i18n';
import { number, type Metric } from './model';
export function percentileBound(metrics: Metric[], quantile: number) {
  const bins = new Map<number, number>();
  let count = 0;
  for (const m of metrics)
    for (const [upper, n] of m.histogram) {
      count += n;
      bins.set(upper, (bins.get(upper) ?? 0) + n);
    }
  if (!count) return null;
  let seen = 0;
  for (const [upper, n] of [...bins].sort(([a], [b]) => a - b)) {
    seen += n;
    if (seen >= count * quantile) return upper;
  }
  return null;
}
export function Distribution({ metric }: { metric: Metric }) {
  const t = useTranslation(),
    hist = metric.histogram,
    max = Math.max(1, ...hist.map(([, n]) => n)),
    total = hist.reduce((n, [, v]) => n + v, 0);
  const width = 400 / hist.length,
    points = [];
  let sum = 0;
  for (const [i, [, count]] of hist.entries()) {
    sum += count;
    points.push(
      ((i + 0.5) * width).toFixed(1) + ',' + (69 - (68 * sum) / Math.max(total, 1)).toFixed(1),
    );
  }
  return (
    <figure className="api-load-distribution">
      <figcaption>{t('api.load.latencyDistribution')}</figcaption>
      <svg
        role="img"
        aria-label={t('api.load.latencyDistribution')}
        viewBox="0 0 400 70"
        preserveAspectRatio="none"
      >
        {hist.map(([upper, count], i) => (
          <rect
            key={upper}
            x={i * width}
            y={70 - (69 * count) / max}
            width={width * 0.92}
            height={(69 * count) / max}
            fill="var(--chart-series-0)"
          >
            <title>{'≤ ' + number(upper) + ' ms · ' + count}</title>
          </rect>
        ))}
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke="var(--chart-series-1)"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </figure>
  );
}
