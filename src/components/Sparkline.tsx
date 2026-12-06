/**
 * A small trend line with its area filled, for a value shown beside it in text. A `null` sample
 * leaves a gap. `max` fixes the top (100 for a percent); otherwise the highest sample sets it.
 * `min` raises the bottom from 0, for a value that only moves within a band (memory).
 * It only repeats what the text says, so it is hidden from screen readers.
 */
export function Sparkline({
  values,
  color,
  max,
  min = 0,
  className,
}: {
  values: readonly (number | null)[];
  /** The chart series token to draw in, 0 to 3. */
  color: 0 | 1 | 2 | 3;
  max?: number;
  min?: number;
  className?: string;
}) {
  const top = max ?? Math.max(0, ...values.map((v) => v ?? 0)) * 1.15;
  const span = Math.max(1, values.length - 1);
  const x = (i: number) => (i / span) * 100;
  const y = (v: number) => 30 - Math.max(0, Math.min(1, (v - min) / (top - min || 1))) * 28;
  const runs: { from: number; to: number; points: string }[] = [];
  let run: string[] = [];
  let from = 0;
  values.forEach((v, i) => {
    if (v === null) {
      if (run.length) runs.push({ from, to: i - 1, points: run.join(' ') });
      run = [];
      return;
    }
    if (!run.length) from = i;
    run.push(`${x(i).toFixed(2)},${y(v).toFixed(2)}`);
  });
  if (run.length) runs.push({ from, to: values.length - 1, points: run.join(' ') });
  const stroke = `var(--chart-series-${color})`;
  return (
    <svg
      className={`sparkline ${className ?? ''}`}
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {runs.map((r) => (
        <g key={r.from}>
          <polygon
            points={`${x(r.from).toFixed(2)},32 ${r.points} ${x(r.to).toFixed(2)},32`}
            fill={stroke}
            fillOpacity="0.18"
          />
          <polyline
            points={r.points}
            fill="none"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      ))}
    </svg>
  );
}
