import { useEffect, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { MeasurementCharts } from './MeasurementCharts';
import { MeasurementSamples } from './MeasurementSamples';
import { number } from './model';
import { compareMedians, summarizeGroup, type MeasureGroup, type ServerRun } from './serverRun';

const phaseKeys = {
  running: 'api.load.running',
  stopping: 'api.measure.stopping',
  stopped: 'api.load.stopped',
  deadline: 'api.measure.timeLimit',
  complete: 'api.load.finished',
  failed: 'api.load.failed',
} as const;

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
  const { samples } = run;
  const lastCompletion = Math.max(0, ...samples.map((s) => s.completedMs));
  const elapsedMs = Math.max(lastCompletion, run.elapsedMs, running ? wall : 0);
  const buckets = run.groups.map((plan) => ({
    plan,
    summary: summarizeGroup(samples.filter((s) => s.group === plan.group)),
  }));
  const total = summarizeGroup(samples);
  const stopCode = samples.find((s) => s.status === 429 || s.status === 503)?.status;
  const phase = run.phase === 'complete' && stopCode ? 'stopped' : run.phase;
  const compared = buckets.length === 2;
  const comparison =
    phase === 'complete' &&
    compared &&
    buckets.every(({ plan, summary }) => summary.count === plan.count)
      ? compareMedians(buckets[0].summary, buckets[1].summary)
      : undefined;
  const duration = phase === 'complete' && lastCompletion > 0 ? lastCompletion : elapsedMs;
  const rate = samples.length >= 2 && duration > 0 ? (samples.length * 1000) / duration : undefined;
  const latencyCount = t('api.measure.latencyCount', { count: total.transfers });
  const values = [
    [
      t('api.measure.completionRate'),
      rate === undefined ? '—' : number(rate) + ' ' + t('api.measure.rateUnit'),
      t('api.measure.planFraction', { count: total.count, budget: run.count }),
    ],
    [
      t('api.measure.failures'),
      total.count ? number((100 * total.errors) / total.count) + '%' : '—',
      t('api.measure.countFraction', { errors: total.errors, count: total.count }),
    ],
    [
      t('api.measure.latencyP50'),
      total.p50 == null ? '—' : t('api.measure.ms', { value: number(total.p50) }),
      latencyCount,
    ],
    [
      t('api.measure.latencyP95'),
      total.transfers < 20 ? '—' : t('api.measure.ms', { value: number(total.p95) }),
      latencyCount,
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
        {stopCode && (
          <p className="api-measure-error">{t('api.measure.stopCode', { status: stopCode })}</p>
        )}
        {phase === 'deadline' && (
          <p>{t('api.measure.partial', { completed: samples.length, count: run.count })}</p>
        )}
      </header>
      <div className="api-measure-progress">
        <div>
          <span>
            {t('api.measure.completed')}{' '}
            <strong>
              {samples.length} / {run.count}
            </strong>
          </span>
          <span>
            {t('api.measure.concurrentSummary', {
              count: Math.max(...run.groups.map((g) => g.slots)),
            })}
          </span>
          <span>
            {t('api.measure.duration', { seconds: number(Math.floor(elapsedMs / 100) / 10) })}
          </span>
        </div>
        <progress aria-label={t('api.measure.completed')} value={samples.length} max={run.count} />
      </div>
      <dl className="api-measure-kpis">
        {values.map(([label, value, note]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
            <dd className="api-measure-note">{note}</dd>
          </div>
        ))}
      </dl>
      <p className="api-measure-note">
        {t('api.measure.metricsHelp')} {t('api.measure.percentileHelp')}
      </p>
      <MeasurementCharts samples={samples} elapsedMs={duration} />
      {!compared && total.count > 0 && (
        <p className="api-measure-run-stats">
          {t('api.measure.peak')} <strong>{total.peakInFlight || '—'}</strong>
          {!!total.statuses.length && (
            <span>
              {t('api.measure.codes')}{' '}
              <strong>
                {total.statuses.map(([code, count]) => code + ' × ' + count).join(' · ')}
              </strong>
            </span>
          )}
        </p>
      )}
      {compared && (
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
        </>
      )}
      {samples.length ? (
        <MeasurementSamples run={run} />
      ) : (
        <p className="api-measure-note">
          {t(running ? 'api.measure.awaitSamples' : 'api.measure.noSamples')}
        </p>
      )}
    </section>
  );
}
