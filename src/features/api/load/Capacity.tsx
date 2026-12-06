import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number, type StageResult, type Stage } from './model';

export function buildSteps(start: number, step: number, max: number, seconds: number): Stage[] {
  if (
    ![start, step, max, seconds].every(Number.isSafeInteger) ||
    start < 1 ||
    step < 1 ||
    max < start ||
    max > 20000 ||
    seconds < 1 ||
    seconds > 86400
  )
    return [];
  const count = Math.ceil((max - start) / step) + 1;
  if (count > 128 || count * seconds > 86400) return [];
  return Array.from({ length: count }, (_, i) => ({
    target: Math.min(max, start + i * step),
    seconds,
    ramp: false,
  }));
}
export function StepBuilder({ apply }: { apply: (rows: Stage[]) => void }) {
  const t = useTranslation(),
    [args, setArgs] = useState([10, 10, 50, 30]);
  const rows = buildSteps(args[0], args[1], args[2], args[3]);
  return (
    <div className="api-load-row">
      {(['firstTarget', 'increment', 'cap', 'seconds'] as const).map((k, i) => (
        <label key={k}>
          {t(('api.load.' + k) as 'api.load.cap')}
          <input
            type="number"
            min="1"
            value={args[i]}
            onChange={(e) => setArgs(args.map((n, j) => (i === j ? Number(e.target.value) : n)))}
          />
        </label>
      ))}
      <button disabled={!rows.length} onClick={() => apply(rows)}>
        {t('api.load.buildSteps')}
      </button>
    </div>
  );
}
// For a convex latency curve, pick the largest upward change of slope, ignoring noisy plateaus.
export function knee(rows: StageResult[]) {
  let best: StageResult | null = null,
    max = 0;
  for (let i = 1; i < rows.length - 1; i++) {
    const [a, b, c] = rows.slice(i - 1, i + 2);
    if (b.target <= a.target || c.target <= b.target) continue;
    const previous = (b.p95 - a.p95) / (b.target - a.target),
      next = (c.p95 - b.p95) / (c.target - b.target);
    const gain = next - Math.max(0, previous);
    if (gain > max && next > 2 * Math.max(0, previous) && c.p95 > 1.2 * b.p95) {
      max = gain;
      best = b;
    }
  }
  return best;
}
export function Capacity({ rows }: { rows: StageResult[] }) {
  const t = useTranslation(),
    last = rows.filter((r) => r.passed).at(-1),
    point = knee(rows);
  return (
    <section>
      <strong>{t('api.load.limit')}</strong>
      {last && (
        <p>
          {t('api.load.capacity', {
            rps: number(last.rps),
            p95: number(last.p95),
            target: number(last.target),
          })}
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>{t('api.load.target')}</th>
            <th>RPS</th>
            <th>p95 ms</th>
            <th>{t('api.load.criteria')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <th>
                {r.target}
                {r === point ? ' · ' + t('api.load.knee') : ''}
              </th>
              <td>{number(r.rps)}</td>
              <td>{number(r.p95)}</td>
              <td>
                {t(
                  r.passed == null
                    ? 'api.load.insufficient'
                    : r.passed
                      ? 'api.load.pass'
                      : 'api.load.fail',
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
