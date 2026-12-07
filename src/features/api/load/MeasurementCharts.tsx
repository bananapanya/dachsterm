import type { ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import {
  completionBins,
  lastCompletion,
  latencyBins,
  number,
  recordedDuration,
  timeBinWidth,
} from './measurementChartData';
import { isServerError, type ServerRun } from './serverRun';

type Samples = ServerRun['samples'];
type Bar = { start: number; end: number; value: number | null; label: string; errorShare?: number };

function Plot({
  title,
  description,
  top,
  zero = '0',
  end,
  start = '0 s',
  legend,
  empty,
  children,
}: {
  title: string;
  description: string;
  top: string;
  zero?: string;
  end: string;
  start?: string;
  legend?: ReactNode;
  empty?: string;
  children: ReactNode;
}) {
  return (
    <figure className="api-measure-trend">
      <figcaption>
        <strong>{title}</strong>
        {legend}
      </figcaption>
      {empty ? (
        <p className="api-measure-chart-empty">{empty}</p>
      ) : (
        <div className="api-measure-plot" role="img" aria-label={description}>
          <span className="api-measure-y-axis">{top}</span>
          <span className="api-measure-y-zero">{zero}</span>
          <div className="api-measure-dots">{children}</div>
          <span className="api-measure-x-start">{start}</span>
          <span className="api-measure-x-end">{end}</span>
        </div>
      )}
    </figure>
  );
}

function Bars({
  rows,
  end,
  top,
  tone,
}: {
  rows: Bar[];
  end: number;
  top: number;
  tone?: 'error' | 'bytes';
}) {
  return rows.map((r) =>
    r.value == null ? null : (
      <span
        key={r.start}
        className="api-measure-bar"
        data-zero={r.value === 0 || undefined}
        data-tone={tone}
        style={{
          left: (r.start / end) * 100 + '%',
          width: ((r.end - r.start) / end) * 100 + '%',
          height: (r.value / top) * 100 + '%',
        }}
        title={r.label}
      >
        {!!r.errorShare && <span style={{ height: r.errorShare + '%' }} />}
      </span>
    ),
  );
}

export function MeasurementCharts({
  samples,
  elapsedMs,
  comparisons = [],
}: {
  samples: Samples;
  elapsedMs: number;
  comparisons?: ServerRun[];
}) {
  const t = useTranslation();
  const endMs = Math.max(elapsedMs, lastCompletion(samples));
  const compareEnd = Math.max(endMs, ...comparisons.map(recordedDuration));
  const bins = completionBins(samples, endMs);
  const width = timeBinWidth(compareEnd);
  const rateBins = comparisons.length ? completionBins(samples, endMs, width) : bins;
  const overlays = comparisons.map((run) =>
    completionBins(run.samples, recordedDuration(run), width),
  );
  const topRate = Math.max(
    1,
    Math.ceil(Math.max(...[rateBins, ...overlays].flatMap((b) => b.map((v) => v.rate)))),
  );
  const topMs = Math.max(1, Math.ceil(Math.max(...samples.map((s) => s.elapsedMs))));
  const topBytes = Math.max(1, ...bins.map((b) => b.bytes));
  const end = number(endMs / 1000) + ' s';
  const spans = (b: { start: number; end: number }) => ({
    from: number(b.start / 1000),
    to: number(b.end / 1000),
  });
  const distribution = latencyBins(samples);
  const limit = distribution.at(-1)?.end ?? 1;
  const population = distribution.reduce((n, b) => n + b.count, 0);
  const maxCount = Math.max(1, ...distribution.map((b) => b.count));
  const codes = new Map<number, number>();
  for (const s of samples)
    if (s.status !== null) codes.set(s.status, (codes.get(s.status) ?? 0) + 1);
  const statuses = [...codes].sort(([a], [b]) => a - b);
  const maxStatus = Math.max(1, ...codes.values());
  const byteSamples = bins.reduce((n, b) => n + b.byteSamples, 0);
  const errors = bins.reduce((n, b) => n + b.errors, 0);
  const none = samples.length ? undefined : t('api.measure.noSamples');
  const legend = (
    <span className="api-measure-legend">
      <i />
      {t('api.measure.okCompletions')}
      <i className="failed" />
      {t('api.load.errors')}
    </span>
  );
  return (
    <div className="api-measure-charts">
      <Plot
        title={t('api.measure.trend')}
        description={t('api.measure.plotLabel', {
          count: samples.length,
          top: topMs,
          end: number(endMs / 1000),
        })}
        top={topMs + ' ms'}
        zero="0 ms"
        end={end}
        legend={legend}
        empty={none}
      >
        {samples.map((s) => (
          <i
            key={s.index}
            className={isServerError(s) ? 'failed' : undefined}
            style={{
              left: (s.completedMs / (endMs || 1)) * 100 + '%',
              bottom: (s.elapsedMs / topMs) * 100 + '%',
            }}
            title={t('api.measure.point', { index: s.index, value: number(s.elapsedMs) })}
          />
        ))}
      </Plot>
      <Plot
        title={t('api.measure.rateTrend')}
        description={t('api.measure.rateChart', { top: topRate, end: number(compareEnd / 1000) })}
        top={topRate + ' ' + t('api.measure.rateUnit')}
        end={number(compareEnd / 1000) + ' s'}
        empty={
          !rateBins.length && !overlays.some((b) => b.length)
            ? t('api.measure.noIntervals')
            : undefined
        }
        legend={
          comparisons.length ? (
            <span className="api-measure-legend api-measure-series">
              {[null, ...comparisons].map((run, i) => (
                <span
                  key={run?.id ?? 'primary'}
                  title={run ? run.method + ' ' + run.url : undefined}
                >
                  <i style={{ background: 'var(--chart-series-' + i + ')' }} />
                  {t('api.measure.selectedSeries', { n: i + 1 })}
                </span>
              ))}
            </span>
          ) : (
            legend
          )
        }
      >
        <Bars
          rows={rateBins.map((b) => ({
            ...b,
            value: b.rate,
            errorShare: b.count ? (100 * b.errors) / b.count : 0,
            label: t('api.measure.rateBin', {
              ...spans(b),
              count: b.count,
              errors: b.errors,
              rate: number(b.rate),
            }),
          }))}
          end={compareEnd}
          top={topRate}
        />
        {overlays.length > 0 && compareEnd > 0 && (
          <svg
            className="api-measure-overlays"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {overlays.map((line, i) => (
              <polyline
                key={comparisons[i].id}
                fill="none"
                stroke={'var(--chart-series-' + (i + 1) + ')'}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={i === 1 ? '5 2' : undefined}
                points={line
                  .flatMap((b) =>
                    [b.start, b.end].map(
                      (x) => (100 * x) / compareEnd + ',' + (100 - (100 * b.rate) / topRate),
                    ),
                  )
                  .join(' ')}
              />
            ))}
          </svg>
        )}
      </Plot>
      <figure className="api-measure-trend">
        <figcaption>
          <strong>{t('api.measure.codes')}</strong>
        </figcaption>
        {statuses.length ? (
          <div
            className="api-measure-code-bars"
            role="img"
            aria-label={statuses.map(([code, n]) => 'HTTP ' + code + ' × ' + n).join(', ')}
          >
            {statuses.map(([code, n]) => (
              <div key={code}>
                <span>HTTP {code}</span>
                <div>
                  <i
                    data-failed={code >= 400 || undefined}
                    style={{ width: (100 * n) / maxStatus + '%' }}
                  />
                </div>
                <b>{number(n)}</b>
              </div>
            ))}
          </div>
        ) : (
          <p className="api-measure-chart-empty">{t('api.measure.noStatusCodes')}</p>
        )}
      </figure>
      <Plot
        title={t('api.measure.latencyHistogram')}
        description={t('api.measure.latencyCount', { count: population })}
        top={number(maxCount)}
        end={number(limit) + ' ms'}
        start="0 ms"
        empty={!population ? t('api.measure.noLatencies') : undefined}
        legend={<small>{t('api.measure.latencyCount', { count: population })}</small>}
      >
        <Bars
          rows={distribution.map((b) => ({
            ...b,
            value: b.count,
            label: t('api.measure.latencyBin', {
              from: number(b.start),
              to: number(b.end),
              count: b.count,
            }),
          }))}
          end={limit}
          top={maxCount}
        />
      </Plot>
      <Plot
        title={t('api.measure.errorTrend')}
        description={t('api.measure.countFraction', { errors, count: samples.length })}
        top="100%"
        zero="0%"
        end={end}
        empty={none}
        legend={<small>{t('api.measure.countFraction', { errors, count: samples.length })}</small>}
      >
        <Bars
          rows={bins.map((b) => ({
            ...b,
            value: b.errorPercent,
            label: t('api.measure.errorBin', {
              ...spans(b),
              errors: b.errors,
              count: b.count,
              percent: number(b.errorPercent),
            }),
          }))}
          end={endMs}
          top={100}
          tone="error"
        />
      </Plot>
      <Plot
        title={t('api.measure.byteTrend')}
        description={t('api.measure.byteSamples', { count: byteSamples, total: samples.length })}
        top={number(topBytes) + ' B'}
        zero="0 B"
        end={end}
        empty={!byteSamples ? t('api.measure.noBytes') : undefined}
        legend={
          <small>
            {t('api.measure.byteSamples', { count: byteSamples, total: samples.length })}
          </small>
        }
      >
        <Bars
          rows={bins.map((b) => ({
            ...b,
            value: b.byteSamples ? b.bytes : null,
            label: t('api.measure.byteBin', {
              ...spans(b),
              bytes: number(b.bytes),
              count: b.byteSamples,
            }),
          }))}
          end={endMs}
          top={topBytes}
          tone="bytes"
        />
      </Plot>
    </div>
  );
}
