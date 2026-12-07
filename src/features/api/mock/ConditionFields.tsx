import { Icon } from '../../../components/Icon';
import { SuggestInput } from '../../../components/SuggestInput';
import { useTranslation } from '../../../lib/i18n';
import { requestHeaderNames } from '../request/headerNames';
import {
  changeSource,
  fieldSources,
  firstCondition,
  formatField,
  needsName,
  needsValue,
  operators,
  parseField,
  pathVariables,
  type FieldSource,
} from './condition';
import type { Condition, Rule } from './model';

const namePlaceholders: Partial<Record<FieldSource, string>> = {
  query: 'page',
  header: 'X-User-Id',
  path: 'id',
  cookie: 'session',
  json: '$.order.id',
  xml: '//order/id',
};
const valuePlaceholders: Record<string, string> = {
  range: '1..10',
  oneOf: 'A, B, C',
  regex: '^A\\d+$',
};

export function ConditionFields({
  rule,
  path,
  change,
}: {
  rule: Rule;
  path: string;
  change: (fields: Partial<Rule>) => void;
}) {
  const t = useTranslation();
  const conditions = rule.conditions ?? [];
  const edit = (index: number, fields: Partial<Condition>) =>
    change({ conditions: conditions.map((c, i) => (i === index ? { ...c, ...fields } : c)) });
  const names = (source: FieldSource) =>
    source === 'header' ? requestHeaderNames : source === 'path' ? pathVariables(path) : undefined;
  return (
    <div className="api-mock-conditions" role="group" aria-label={t('api.mock.conditions')}>
      <div className="api-mock-line">
        <strong>{t('api.mock.conditions')}</strong>
        {conditions.length > 1 && (
          <select
            aria-label={t('api.mock.matchMode')}
            value={rule.any ? 'any' : 'all'}
            onChange={(event) => change({ any: event.target.value === 'any' })}
          >
            <option value="all">{t('api.mock.matchAll')}</option>
            <option value="any">{t('api.mock.matchAny')}</option>
          </select>
        )}
      </div>
      {conditions.map((condition, i) => {
        const { source, name } = parseField(condition.field);
        return (
          <div key={i} className="api-mock-condition">
            <select
              aria-label={t('api.mock.source')}
              value={source}
              onChange={(event) =>
                edit(i, { field: changeSource(condition.field, event.target.value as FieldSource) })
              }
            >
              {fieldSources.map((value) => (
                <option key={value} value={value}>
                  {t(`api.mock.source.${value}`)}
                </option>
              ))}
            </select>
            {needsName(source) && (
              <SuggestInput
                aria-label={t('api.mock.sourceName')}
                placeholder={namePlaceholders[source] ?? t('api.mock.sourceName')}
                spellCheck={false}
                options={names(source)}
                value={name}
                onValue={(next) => edit(i, { field: formatField(source, next) })}
              />
            )}
            <select
              aria-label={t('api.mock.operator')}
              value={condition.op}
              onChange={(event) => edit(i, { op: event.target.value })}
            >
              {operators.map((op) => (
                <option key={op} value={op}>
                  {t(`api.mock.op.${op}`)}
                </option>
              ))}
            </select>
            {needsValue(condition.op) && (
              <input
                aria-label={t('api.mock.expected')}
                placeholder={valuePlaceholders[condition.op] ?? t('api.mock.expected')}
                spellCheck={false}
                value={condition.value ?? ''}
                onChange={(event) => edit(i, { value: event.target.value })}
              />
            )}
            <button
              type="button"
              className="api-mock-icon"
              title={t('common.delete')}
              aria-label={t('common.delete')}
              onClick={() => change({ conditions: conditions.filter((_, j) => j !== i) })}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="api-mock-add"
        onClick={() => change({ conditions: [...conditions, firstCondition(path)] })}
      >
        <Icon name="plus" size={14} />
        {t('api.mock.addCondition')}
      </button>
    </div>
  );
}
