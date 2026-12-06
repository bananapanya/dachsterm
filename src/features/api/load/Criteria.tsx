import { useTranslation } from '../../../lib/i18n';
import { metricKeys, type Criterion } from './model';
export function Criteria({
  rows,
  change,
  paths,
}: {
  rows: Criterion[];
  change: (rows: Criterion[]) => void;
  paths: string[];
}) {
  const t = useTranslation();
  return (
    <fieldset>
      <legend>{t('api.load.criteria')}</legend>
      {rows.map((r, i) => {
        const patch = (v: Partial<Criterion>) =>
          change(rows.map((p, j) => (i === j ? { ...r, ...v } : p)));
        return (
          <div key={i} className="api-load-row">
            <select
              aria-label={t('api.load.flow')}
              value={r.path}
              onChange={(e) => patch({ path: e.target.value })}
            >
              <option value="">{t('api.load.all')}</option>
              {paths.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <select
              aria-label={t('api.load.metrics')}
              value={r.metric}
              onChange={(e) => patch({ metric: e.target.value as Criterion['metric'] })}
            >
              {metricKeys.map((k) => (
                <option key={k} value={k}>
                  {k === 'baselineP95' ? t('api.load.deltaLimit') : k}
                </option>
              ))}
            </select>
            <select
              aria-label={t('api.mock.operator')}
              value={r.op}
              onChange={(e) => patch({ op: e.target.value as Criterion['op'] })}
            >
              {(['lt', 'lte', 'gt', 'gte'] as const).map((v, j) => (
                <option key={v} value={v}>
                  {['<', '≤', '>', '≥'][j]}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="any"
              aria-label={t('api.mock.expected')}
              value={r.value}
              onChange={(e) => patch({ value: Number(e.target.value) })}
            />
            <label>
              <input
                type="checkbox"
                checked={r.stop}
                onChange={(e) => patch({ stop: e.target.checked })}
              />
              {t('api.load.breachStop')}
            </label>
            {r.stop && (
              <label>
                {t('api.load.grace')}
                <input
                  type="number"
                  min="0"
                  value={r.graceSeconds}
                  onChange={(e) => patch({ graceSeconds: Number(e.target.value) })}
                />
              </label>
            )}
            <button
              aria-label={t('common.delete')}
              onClick={() => change(rows.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        );
      })}
      <button
        onClick={() =>
          change([
            ...rows,
            { path: '', metric: 'p95', op: 'lt', value: 300, stop: false, graceSeconds: 0 },
          ])
        }
      >
        {t('api.load.addCriterion')}
      </button>
    </fieldset>
  );
}
