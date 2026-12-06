import { useEffect, useId, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number } from './model';
import { isServerError, responsePercentiles, type ServerRun } from './serverRun';

const phaseKeys = {
  running: 'api.load.running',
  stopping: 'api.measure.stopping',
  stopped: 'api.load.stopped',
  complete: 'api.load.finished',
  failed: 'api.load.failed',
} as const;

function LatencyTrend({ run, elapsedMs }: { run: ServerRun; elapsedMs: number }) {
  const t = useTranslation();
  const top = Math.max(1, Math.ceil(Math.max(...run.samples.map((s) => s.elapsedMs))));
  const end = Math.max(elapsedMs, run.samples.at(-1)?.completedMs ?? 0, 1);
  return (
    <figure className="api-measure-trend">
      <figcaption>
        <strong>{t('api.measure.trend')}</strong>
        <span className="api-measure-legend">
          <i />
          {t('api.measure.response')} <i className="failed" />
          {t('api.load.errors')}
        </span>
      </figcaption>
      <div
        className="api-measure-plot"
        role="img"
        aria-label={t('api.measure.plotLabel', {
          count: run.samples.length,
          top,
          end: number(end / 1000),
        })}
      >
        <span className="api-measure-y-axis">{top} ms</span>
        <span className="api-measure-y-zero">0 ms</span>
        <div className="api-measure-dots">
          {run.samples.map((s) => (
            <i
              key={s.index}
              className={isServerError(s) ? 'failed' : undefined}
              style={{
                left: (s.completedMs / end) * 100 + '%',
                bottom: (s.elapsedMs / top) * 100 + '%',
              }}
              title={t('api.measure.point', { index: s.index, value: number(s.elapsedMs) })}
            />
          ))}
        </div>
        <span className="api-measure-x-start">0 s</span>
        <span className="api-measure-x-end">{number(end / 1000)} s</span>
      </div>
    </figure>
  );
}

export function ServerMeasurementResults({ run }: { run: ServerRun }) {
  const t = useTranslation();
  const help = useId();
  const running = run.phase === 'running' || run.phase === 'stopping';
  const [wall, setWall] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setWall(performance.now() - run.started), 500);
    return () => window.clearInterval(timer);
  }, [running, run.started]);
  const elapsedMs = running ? Math.max(wall, run.elapsedMs) : run.elapsedMs;
  const { samples } = run;
  const { p50, p95 } = responsePercentiles(samples);
  const ms = (value?: number) =>
    value === undefined ? '—' : t('api.measure.ms', { value: number(value) });
  const errors = samples.filter(isServerError).length;
  const stopCode = samples.find((s) => s.status === 429 || s.status === 503)?.status;
  const phase = run.phase === 'complete' && stopCode ? 'stopped' : run.phase;
  const metrics = [
    [
      t('api.measure.throughput'),
      elapsedMs && samples.length ? number((1000 * samples.length) / elapsedMs) : '—',
    ],
    [t('api.measure.p50'), ms(p50)],
    [t('api.measure.p95'), ms(p95)],
    [
      t('api.load.errors'),
      samples.length
        ? t('api.measure.errorRate', {
            count: errors,
            percent: number((100 * errors) / samples.length),
          })
        : '—',
    ],
  ];
  return (
    <section className="api-measure-report" aria-label={t('api.measure.results')}>
      <header className="api-measure-results">
        <h3>{t('api.measure.results')}</h3>
        <span role="status">{t(phaseKeys[phase])}</span>
        <p>
          <strong>{run.method}</strong> {run.url}
        </p>
        {stopCode && <p>{t('api.measure.stopCode', { status: stopCode })}</p>}
      </header>
      <div className="api-measure-progress">
        <div>
          <span>
            {t('api.measure.completed')}{' '}
            <strong>
              {samples.length} / {run.count}
            </strong>
          </span>
          <span>{t('api.measure.concurrentSummary', { count: run.concurrency })}</span>
          <span>
            {t('api.measure.duration', { seconds: number(Math.floor(elapsedMs / 100) / 10) })}
          </span>
        </div>
        <progress aria-label={t('api.measure.completed')} value={samples.length} max={run.count} />
      </div>
      <dl aria-describedby={help}>
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p id={help} className="api-measure-note">
        {t('api.measure.metricsHelp')}
      </p>
      {!!samples.length && (
        <>
          <LatencyTrend run={run} elapsedMs={elapsedMs} />
          <table aria-label={t('api.measure.samples')}>
            <caption>{t('api.measure.samples')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('api.measure.sample')}</th>
                <th scope="col">{t('api.measure.status')}</th>
                <th scope="col">{t('api.measure.elapsed')}</th>
                <th scope="col">{t('api.load.errors')}</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((s) => (
                <tr key={s.index}>
                  <th scope="row">{s.index}</th>
                  <td>{s.status ?? '—'}</td>
                  <td>{ms(s.elapsedMs)}</td>
                  <td className={isServerError(s) ? 'api-measure-error' : undefined}>
                    {s.error ?? (isServerError(s) ? t('api.measure.httpError') : '—')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
