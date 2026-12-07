import { useTranslation } from '../../../lib/i18n';
import type { Summary } from './model';
import { delta } from './report';
import { errorRate, latency, signed, throughput, valueWithUnit } from './runHistoryMetrics';

export function RunComparison({
  selected,
  reference,
  runName,
}: {
  selected: Summary[];
  reference: Summary;
  runName: (s: Summary) => string;
}) {
  const t = useTranslation();
  const measures: [string, (s: Summary) => number | null, string, string][] = [
    [t('api.load.count'), (s) => s.final.total.count, '', ''],
    [t('api.measure.elapsed'), (s) => s.final.elapsed, ' s', ' s'],
    [t('api.load.averageRps'), throughput, ' RPS', '%'],
    [t('api.measure.failures'), errorRate, '%', ' ' + t('api.load.pointsUnit')],
    ['p95', (s) => latency(s, 'p95'), ' ms', '%'],
    ['p99', (s) => latency(s, 'p99'), ' ms', '%'],
  ];
  return (
    <div className="api-load-run-comparison">
      <div className="api-load-report-heading">
        <h3>{t('api.load.compareTable')}</h3>
        <span className="api-load-note">
          {t('api.load.compareReference', { run: runName(reference) })}
        </span>
      </div>
      <table aria-label={t('api.load.compareTable')}>
        <thead>
          <tr>
            <th scope="col">{t('api.load.metric')}</th>
            {selected.map((s) => (
              <th scope="col" key={s.id}>
                {runName(s)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {measures.map(([name, read, unit, suffix]) => {
            const before = read(reference);
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                {selected.map((s) => {
                  const value = read(s);
                  const difference =
                    value == null || before == null
                      ? null
                      : suffix === '%'
                        ? delta(value, before)
                        : value - before;
                  return (
                    <td key={s.id}>
                      <b>{valueWithUnit(value, unit)}</b>
                      {s.id !== reference.id && <small>Δ {signed(difference, suffix)}</small>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
