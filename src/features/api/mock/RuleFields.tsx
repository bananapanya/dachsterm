import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { MockReplyBody } from './MockReplyBody';
import type { Condition, Reply, Rule } from './model';

const ops = [
  'eq',
  'ne',
  'contains',
  'starts',
  'regex',
  'exists',
  'missing',
  'gt',
  'lt',
  'range',
  'oneOf',
] as const;
const blank = (): Rule => ({ responses: [{ status: 200, body: '' }] });
export function RuleFields({
  rules,
  change,
  readOnly,
}: {
  rules: Rule[];
  readOnly: boolean;
  change: (v: Rule[]) => void;
}) {
  const t = useTranslation(),
    [selected, select] = useState(0);
  const index = Math.max(0, Math.min(selected, rules.length - 1)),
    rule = rules[index];
  const patch = (fields: Partial<Rule>) =>
    change(rules.map((r, i) => (i === index ? { ...r, ...fields } : r)));
  function move(step: number) {
    const list = rules.slice();
    list.splice(index + step, 0, ...list.splice(index, 1));
    change(list);
    select(index + step);
  }
  const editCondition = (i: number, fields: Partial<Condition>) =>
    patch({ conditions: rule.conditions?.map((v, j) => (i === j ? { ...v, ...fields } : v)) });
  const editReply = (i: number, fields: Partial<Reply>) =>
    patch({ responses: rule.responses.map((v, j) => (i === j ? { ...v, ...fields } : v)) });
  return (
    <fieldset className="api-mock-rule">
      <legend>{t('api.mock.rules')}</legend>
      <div className="form-actions">
        <select
          value={index}
          aria-label={t('api.mock.rule')}
          onChange={(e) => select(Number(e.target.value))}
        >
          {rules.map((_, i) => (
            <option value={i} key={i}>
              {t('api.mock.rule')} {i + 1}
            </option>
          ))}
        </select>
        {rules.length > 1 && (
          <>
            {' '}
            <button disabled={!index} aria-label={t('api.mock.earlier')} onClick={() => move(-1)}>
              ↑
            </button>
            <button
              disabled={index >= rules.length - 1}
              aria-label={t('api.mock.later')}
              onClick={() => move(1)}
            >
              ↓
            </button>{' '}
          </>
        )}
        <button
          onClick={() => {
            change([...rules, blank()]);
            select(rules.length);
          }}
        >
          {t('api.mock.addRule')}
        </button>
        <button disabled={!rule} onClick={() => change(rules.filter((_, j) => j !== index))}>
          {t('common.delete')}
        </button>
      </div>
      {rule && (
        <>
          {(rule.conditions?.length ?? 0) > 1 && (
            <label>
              <input
                type="checkbox"
                checked={!!rule.any}
                onChange={(e) => patch({ any: e.target.checked })}
              />
              {t('api.mock.any')}
            </label>
          )}
          {(rule.conditions ?? []).map((c, i) => (
            <div key={i} className="api-mock-fields api-mock-condition">
              <label>
                {t('api.mock.field')}
                <input
                  value={c.field}
                  onChange={(e) => editCondition(i, { field: e.target.value })}
                />
              </label>
              <select
                value={c.op}
                aria-label={t('api.mock.operator')}
                onChange={(e) => editCondition(i, { op: e.target.value })}
              >
                {ops.map((op) => (
                  <option key={op}>{op}</option>
                ))}
              </select>
              <input
                disabled={c.op === 'exists' || c.op === 'missing'}
                aria-label={t('api.mock.expected')}
                value={c.value ?? ''}
                onChange={(e) => editCondition(i, { value: e.target.value })}
              />
              <button
                aria-label={t('common.delete')}
                onClick={() => patch({ conditions: rule.conditions?.filter((_, j) => j !== i) })}
              >
                ×
              </button>
            </div>
          ))}
          <button
            onClick={() =>
              patch({
                conditions: [...(rule.conditions ?? []), { field: 'path.id', op: 'eq', value: '' }],
              })
            }
          >
            {t('api.mock.addCondition')}
          </button>
          {rule.responses.map((r, i) => (
            <fieldset className="api-mock-reply" key={i}>
              <legend>
                {t('api.mock.response')} {i + 1}
              </legend>
              <label className="api-mock-response-status">
                {t('api.mock.status')}
                <input
                  type="number"
                  value={r.status}
                  min={200}
                  max={599}
                  onChange={(e) => editReply(i, { status: Number(e.target.value) })}
                />
              </label>
              <MockReplyBody
                key={index}
                value={r.body ?? ''}
                readOnly={readOnly}
                change={(body) => editReply(i, { body })}
              />
              <details className="api-mock-extra">
                <summary>{t('api.mock.responseOptions')}</summary>
                <div className="api-mock-fields">
                  {(['delayMs', 'maxDelayMs', 'errorPercent'] as const).map((k) => (
                    <label key={k}>
                      {t(('api.mock.' + k) as 'api.mock.status')}
                      <input
                        type="number"
                        value={r[k] ?? 0}
                        min={0}
                        max={k === 'errorPercent' ? 100 : undefined}
                        onChange={(e) => editReply(i, { [k]: Number(e.target.value) })}
                      />
                    </label>
                  ))}
                  <select
                    aria-label={t('api.mock.errorMode')}
                    value={r.errorMode ?? 'status'}
                    onChange={(e) => editReply(i, { errorMode: e.target.value })}
                  >
                    {['status', 'timeout', 'disconnect'].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </div>
                <label>
                  {t('api.mock.responseFile')}
                  <input
                    value={r.file ?? ''}
                    onChange={(e) => editReply(i, { file: e.target.value })}
                  />
                </label>
              </details>
              <button
                className="api-mock-remove-reply"
                disabled={rule.responses.length === 1}
                onClick={() => patch({ responses: rule.responses.filter((_, j) => i !== j) })}
              >
                {t('common.delete')}
              </button>
            </fieldset>
          ))}
          {rule.responses.length > 1 && (
            <label>
              <input
                type="checkbox"
                checked={!!rule.repeatLast}
                onChange={(e) => patch({ repeatLast: e.target.checked })}
              />
              {t('api.mock.repeatLast')}
            </label>
          )}
          <button
            onClick={() => patch({ responses: [...rule.responses, { status: 200, body: '' }] })}
          >
            {t('api.mock.addResponse')}
          </button>
        </>
      )}
    </fieldset>
  );
}
