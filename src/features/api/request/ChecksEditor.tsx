import { useTranslation } from '../../../lib/i18n';
import { checkTargets, checkOps, type CheckRule, type RequestData } from './model';
export function ChecksEditor({ doc, change }: { doc: RequestData; change(v: CheckRule[]): void }) {
  const t = useTranslation();
  const rows = doc.checks ?? [];
  const edit = (index: number, patch: Partial<CheckRule>) =>
    change(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <div className="api-check-rules">
      {rows.map((r, i) => (
        <fieldset key={i} className="api-check-rule">
          <legend>{t('api.check.ruleNumber', { number: i + 1 })}</legend>
          <label className="api-rule-name">
            {t('common.name')}
            <input value={r.label} onChange={(e) => edit(i, { label: e.target.value })} />
          </label>
          <label>
            {t('api.check.target')}
            <select
              value={r.target}
              onChange={(e) => edit(i, { target: e.target.value as CheckRule['target'] })}
            >
              {checkTargets
                .filter((v) =>
                  doc.method === 'TCP'
                    ? !['schema', 'status', 'header'].includes(v)
                    : !['field', 'hex'].includes(v),
                )
                .filter((v) => v !== 'schema' || !!doc.responseSchemas || r.target === v)
                .map((v) => (
                  <option key={v} value={v}>
                    {t(('api.check.' + v) as `api.check.${typeof v}`)}
                  </option>
                ))}
            </select>
          </label>
          {['header', 'jsonPath', 'xPath', 'field', 'hex'].includes(r.target) && (
            <label>
              {t('api.check.selector')}
              <input
                placeholder={r.target === 'hex' ? '0:4' : undefined}
                value={r.selector}
                onChange={(e) => edit(i, { selector: e.target.value })}
              />
            </label>
          )}
          {r.target !== 'schema' && (
            <>
              <label>
                {t('api.check.op')}
                <select
                  value={r.op}
                  onChange={(e) => edit(i, { op: e.target.value as CheckRule['op'] })}
                >
                  {checkOps.map((v) => (
                    <option key={v} value={v}>
                      {t(('api.check.' + v) as `api.check.${typeof v}`)}
                    </option>
                  ))}
                </select>
              </label>
              {!['exists', 'missing'].includes(r.op) && (
                <label>
                  {t('api.check.expected')}
                  <input
                    value={r.expected}
                    placeholder={r.op === 'range' ? '200..299' : undefined}
                    onChange={(e) => edit(i, { expected: e.target.value })}
                  />
                </label>
              )}
            </>
          )}
          <button
            className="api-rule-remove"
            onClick={() => change(rows.filter((_, n) => i !== n))}
          >
            {t('common.delete')}
          </button>
        </fieldset>
      ))}
      <button
        className="api-add-row"
        onClick={() =>
          change([
            ...rows,
            doc.method === 'TCP'
              ? { label: '', target: 'field', selector: '', op: 'exists', expected: '' }
              : { label: '', target: 'status', selector: '', op: 'eq', expected: '200' },
          ])
        }
      >
        {t('api.check.add')}
      </button>
    </div>
  );
}
