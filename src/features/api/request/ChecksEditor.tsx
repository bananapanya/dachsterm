import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { checkTargets, checkOps, type CheckRule, type RequestData } from './model';
import { useEditableRows } from './useEditableRows';

type DraftCheck = Omit<CheckRule, 'target' | 'op'> & {
  target: CheckRule['target'] | '';
  op: CheckRule['op'] | '';
};
const empty: DraftCheck = { target: '', selector: '', op: '', expected: '', label: '' };
const selectorTargets = ['header', 'jsonPath', 'xPath', 'field', 'hex'];
function configured(rule: DraftCheck): rule is CheckRule {
  if (!rule.target || !rule.op || (selectorTargets.includes(rule.target) && !rule.selector.trim()))
    return false;
  if (rule.target === 'schema' || rule.op === 'exists' || rule.op === 'missing') return true;
  if (rule.expected !== '') return true;
  return ['eq', 'ne'].includes(rule.op) && !['time', 'size', 'status'].includes(rule.target);
}
export function ChecksEditor({ doc, change }: { doc: RequestData; change(v: CheckRule[]): void }) {
  const t = useTranslation();
  const { rows, edit, remove, isBlank } = useEditableRows(
    doc.checks ?? [],
    empty,
    configured,
    change,
    'checks',
  );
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
              onChange={(e) => {
                const target = e.target.value as DraftCheck['target'];
                edit(i, target === 'schema' && !r.op ? { target, op: 'eq' } : { target });
              }}
            >
              <option value="">{t('api.vars.notSelected')}</option>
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
          {selectorTargets.includes(r.target) && (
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
                  onChange={(e) => edit(i, { op: e.target.value as DraftCheck['op'] })}
                >
                  <option value="">{t('api.vars.notSelected')}</option>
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
          {!isBlank(i) && (
            <button
              className="api-rule-remove"
              aria-label={t('common.delete')}
              title={t('common.delete')}
              onClick={() => remove(i)}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </fieldset>
      ))}
    </div>
  );
}
