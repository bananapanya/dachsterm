import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number } from './model';

export type Line = { label: string; values: (number | null)[] };

export function LoadGraph({
  title,
  series,
  xs,
  cursor,
  move,
  range,
}: {
  title?: string;
  series: Line[];
  xs: number[];
  cursor: number;
  move: (n: number) => void;
  range: (a: number, b: number) => void;
}) {
  const t = useTranslation();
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
    <figure className="api-load-graph">
      <figcaption>
        {title && <strong>{title}</strong>}
        <span>{t('api.measure.duration', { seconds: number(xs[cursor]) })}</span>
      </figcaption>
      <div className="api-load-graph-legend">
        {series.map((s, i) => (
          <span key={i}>
            <i aria-hidden="true" style={{ background: 'var(--chart-series-' + (i % 4) + ')' }} />
            {s.label} <b>{number(s.values[cursor])}</b>
          </span>
        ))}
      </div>
      <div className="api-load-plot">
        <div className="api-load-plot-scale" aria-hidden="true">
          <span>{number(max)}</span>
          <span>0</span>
        </div>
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
          onPointerCancel={() => setStart(null)}
          onPointerUp={(e) => {
            const r = e.currentTarget.getBoundingClientRect(),
              end = position(e.clientX - r.left, r.width);
            if (start != null && start !== end) range(Math.min(start, end), Math.max(start, end));
            setStart(null);
          }}
        >
          <path
            d="M0 2 H400 M0 58 H400"
            fill="none"
            stroke="var(--chart-grid)"
            vectorEffect="non-scaling-stroke"
          />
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
                key={index}
                fill="none"
                stroke={'var(--chart-series-' + (index % 4) + ')'}
                strokeDasharray={index >= 4 ? '4 2' : undefined}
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
        <div className="api-load-plot-time" aria-hidden="true">
          <span>0 s</span>
          <span>{number(xs.at(-1))} s</span>
        </div>
      </div>
    </figure>
  );
}
