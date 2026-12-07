import type { ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number } from './model';
import { isServerError, type ServerRun } from './serverRun';

type Samples = ServerRun['samples'];

// Bins cover the observed duration. The final, shorter interval uses its own duration.
export function completionBins(samples: Samples, endMs: number) {
  const desired = Math.max(100, endMs / 16);
  const power = 10 ** Math.floor(Math.log10(desired));
  const widthMs = ([1, 2, 5, 10].find((n) => n * power >= desired) ?? 10) * power;
  const bins = Array.from({ length: Math.max(1, Math.ceil(endMs / widthMs)) }, (_, i) => ({
    start: i * widthMs,
    end: Math.min(endMs, (i + 1) * widthMs),
    count: 0,
    errors: 0,
  }));
  for (const sample of samples) {
    const i = Math.max(0, Math.ceil(sample.completedMs / widthMs) - 1);
    const bin = bins[Math.min(i, bins.length - 1)];
    bin.count++;
    if (isServerError(sample)) bin.errors++;
  }
  return bins.map((bin) => ({ ...bin, rate: (bin.count * 1000) / (bin.end - bin.start) }));
}

function Plot({
  title,
  description,
  top,
  zero,
  end,
  legend,
  children,
}: {
  title: string;
  description: string;
  top: string;
  zero: string;
  end: string;
  legend: string;
  children: ReactNode;
}) {
  const t = useTranslation();
  return (
    <figure className="api-measure-trend">
      <figcaption>
        <strong>{title}</strong>
        <span className="api-measure-legend">
          <i />
          {legend}
          <i className="failed" />
          {t('api.load.errors')}
        </span>
      </figcaption>
      <div className="api-measure-plot" role="img" aria-label={description}>
        <span className="api-measure-y-axis">{top}</span>
        <span className="api-measure-y-zero">{zero}</span>
        <div className="api-measure-dots">{children}</div>
        <span className="api-measure-x-start">0 s</span>
        <span className="api-measure-x-end">{end} s</span>
      </div>
    </figure>
  );
}

export function MeasurementCharts({ samples, elapsedMs }: { samples: Samples; elapsedMs: number }) {
  const t = useTranslation();
  const topMs = Math.max(1, Math.ceil(Math.max(...samples.map((s) => s.elapsedMs))));
  const endMs = Math.max(1, elapsedMs, ...samples.map((s) => s.completedMs));
  const end = number(endMs / 1000);
  const bins = completionBins(samples, endMs);
  const topRate = Math.max(1, Math.ceil(Math.max(...bins.map((bin) => bin.rate))));
  return (
    <div className="api-measure-charts">
      <Plot
        title={t('api.measure.trend')}
        description={t('api.measure.plotLabel', {
          count: samples.length,
          top: topMs,
          end,
        })}
        top={topMs + ' ms'}
        zero="0 ms"
        end={end}
        legend={t('api.measure.okCompletions')}
      >
        {samples.map((sample) => (
          <i
            key={sample.index}
            className={isServerError(sample) ? 'failed' : undefined}
            style={{
              left: (sample.completedMs / endMs) * 100 + '%',
              bottom: (sample.elapsedMs / topMs) * 100 + '%',
            }}
            title={t('api.measure.point', { index: sample.index, value: number(sample.elapsedMs) })}
          />
        ))}
      </Plot>
      <Plot
        title={t('api.measure.rateTrend')}
        description={t('api.measure.rateChart', { top: topRate, end })}
        top={topRate + ' ' + t('api.measure.rateUnit')}
        zero="0"
        end={end}
        legend={t('api.measure.okCompletions')}
      >
        {bins.map((bin) => (
          <span
            key={bin.start}
            className="api-measure-bar"
            style={{
              left: (bin.start / endMs) * 100 + '%',
              width: ((bin.end - bin.start) / endMs) * 100 + '%',
              height: (bin.rate / topRate) * 100 + '%',
            }}
            title={t('api.measure.rateBin', {
              from: number(bin.start / 1000),
              to: number(bin.end / 1000),
              count: bin.count,
              errors: bin.errors,
              rate: number(bin.rate),
            })}
          >
            {bin.errors > 0 && <span style={{ height: (bin.errors / bin.count) * 100 + '%' }} />}
          </span>
        ))}
      </Plot>
    </div>
  );
}
