import { useEffect, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number } from './model';
import {
  compareMedians,
  isServerError,
  summarizeGroup,
  type MeasureGroup,
  type ServerRun,
} from './serverRun';

const phaseKeys = {
  running: 'api.load.running',
  stopping: 'api.measure.stopping',
  stopped: 'api.load.stopped',
  deadline: 'api.measure.timeLimit',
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

function Summary({
  plan,
  summary,
}: {
  plan: MeasureGroup;
  summary: ReturnType<typeof summarizeGroup>;
}) {
  const t = useTranslation();
  const { count, p50, p95, transfers, rps, errors, statuses, peakInFlight } = summary;
  const name = t(
    plan.group === 'baseline'
      ? 'api.measure.baseline'
      : plan.group === 'concurrent'
        ? 'api.measure.concurrent'
        : 'api.measure.fixed',
  );
  return (
    <section className="api-measure-group" aria-label={name}>
      <h4>
        {name} <small>{t('api.measure.concurrentSummary', { count: plan.slots })}</small>
      </h4>
      <p className="api-measure-note">
        {t('api.measure.sampleSize', {
          count,
          budget: plan.count,
          samples: transfers,
        })}
      </p>
      {count > 0 && (
        <dl>
          <div>
            <dt>{t('api.measure.codes')}</dt>
            <dd>{statuses.map(([code, n]) => code + ' × ' + n).join(' · ') || '—'}</dd>
          </div>
          <div>
            <dt>{t('api.load.errors')}</dt>
            <dd>
              {t('api.measure.errorRate', {
                count: errors,
                percent: number((100 * errors) / count),
              })}
            </dd>
          </div>
          {p50 !== undefined && (
            <div>
              <dt>{t(transfers === 1 ? 'api.measure.elapsed' : 'api.measure.p50')}</dt>
              <dd>{t('api.measure.ms', { value: number(p50) })}</dd>
            </div>
          )}
          {peakInFlight > 0 && (
            <div>
              <dt>{t('api.measure.peak')}</dt>
              <dd>{peakInFlight}</dd>
            </div>
          )}
          {rps !== undefined && (
            <div>
              <dt>{t('api.measure.throughput')}</dt>
              <dd>{number(rps)}</dd>
            </div>
          )}
          {transfers >= 20 && (
            <div>
              <dt>{t('api.measure.p95')}</dt>
              <dd>{t('api.measure.ms', { value: number(p95) })}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}

export function ServerMeasurementResults({ run }: { run: ServerRun }) {
  const t = useTranslation();
  const running = run.phase === 'running' || run.phase === 'stopping';
  const [wall, setWall] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setWall(performance.now() - run.started), 500);
    return () => window.clearInterval(timer);
  }, [running, run.started]);
  const elapsedMs = running ? Math.max(wall, run.elapsedMs) : run.elapsedMs;
  const { samples } = run;
  const buckets = run.groups.map((plan) => ({
    plan,
    summary: summarizeGroup(samples.filter((s) => s.group === plan.group)),
  }));
  const multiple = run.count > 1;
  const ms = (value: number) => t('api.measure.ms', { value: number(value) });
  const stopCode = samples.find((s) => s.status === 429 || s.status === 503)?.status;
  const phase = run.phase === 'complete' && stopCode ? 'stopped' : run.phase;
  const comparison =
    phase === 'complete' &&
    buckets.length === 2 &&
    buckets.every(({ plan, summary }) => summary.count === plan.count)
      ? compareMedians(buckets[0].summary, buckets[1].summary)
      : undefined;
  return (
    <section className="api-measure-report" aria-label={t('api.measure.results')}>
      <header className="api-measure-results">
        <h3>{t('api.measure.results')}</h3>
        <span role="status">{t(phaseKeys[phase])}</span>
        <p>
          <strong>{run.method}</strong> {run.url}
        </p>
        {stopCode && <p>{t('api.measure.stopCode', { status: stopCode })}</p>}
        {phase === 'deadline' && (
          <p>{t('api.measure.partial', { completed: samples.length, count: run.count })}</p>
        )}
      </header>
      {(multiple || !samples.length) && (
        <div className="api-measure-progress">
          <div>
            <span>
              {t('api.measure.completed')}{' '}
              <strong>
                {samples.length} / {run.count}
              </strong>
            </span>
            {multiple && (
              <span>
                {t('api.measure.concurrentSummary', {
                  count: Math.max(...run.groups.map((g) => g.slots)),
                })}
              </span>
            )}
            <span>
              {t('api.measure.duration', { seconds: number(Math.floor(elapsedMs / 100) / 10) })}
            </span>
          </div>
          <progress
            aria-label={t('api.measure.completed')}
            value={samples.length}
            max={run.count}
          />
        </div>
      )}
      {!multiple && samples[0] && (
        <div className="api-measure-snapshot">
          <table aria-label={t('api.measure.samples')}>
            <thead>
              <tr>
                <th scope="col">{t('api.measure.status')}</th>
                <th scope="col">{t('api.measure.elapsed')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className={isServerError(samples[0]) ? 'api-measure-error' : undefined}>
                  {samples[0].status ?? '—'}
                </td>
                <td>{ms(samples[0].elapsedMs)}</td>
              </tr>
            </tbody>
          </table>
          {isServerError(samples[0]) && (
            <p className="api-measure-error">{samples[0].error ?? t('api.measure.httpError')}</p>
          )}
        </div>
      )}
      {multiple && (buckets.length === 2 || samples.length > 1) && (
        <>
          <div className="api-measure-comparison">
            {buckets.map(({ plan, summary }) => (
              <Summary key={plan.group} plan={plan} summary={summary} />
            ))}
          </div>
          {comparison && (
            <p className="api-measure-outcome">
              {t('api.measure.medianCompare', { ...comparison, delta: number(comparison.delta) })}
            </p>
          )}
          <p className="api-measure-note">
            {t('api.measure.rateHelp')} {t('api.measure.percentileHelp')}
          </p>
        </>
      )}
      {multiple && !!samples.length && (
        <>
          {samples.length > 1 && <LatencyTrend run={run} elapsedMs={elapsedMs} />}
          <table aria-label={t('api.measure.samples')}>
            <caption>{t('api.measure.samples')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('api.measure.sample')}</th>
                {buckets.length === 2 && <th scope="col">{t('api.measure.groupColumn')}</th>}
                <th scope="col">{t('api.measure.status')}</th>
                <th scope="col">{t('api.measure.elapsed')}</th>
                <th scope="col">{t('api.load.errors')}</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((s) => (
                <tr key={s.index}>
                  <th scope="row">{s.index}</th>
                  {buckets.length === 2 && (
                    <td>
                      {t(
                        s.group === 'baseline' ? 'api.measure.baseline' : 'api.measure.concurrent',
                      )}
                    </td>
                  )}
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
