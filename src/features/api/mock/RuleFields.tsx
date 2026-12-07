import { useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { needsName, needsValue, parseField, type Operator } from './condition';
import { ConditionFields } from './ConditionFields';
import { jsonReply, type Condition, type Rule } from './model';
import { OrderedRows } from './OrderedRows';
import { ReplyFields } from './ReplyFields';
import {
  addCase,
  duplicateItem,
  isUnreachable,
  moveItem,
  statusesOf,
  takesEverything,
} from './ruleOrder';

const symbols: Record<string, string> = { eq: '=', ne: '≠', gt: '>', lt: '<' };

/**
 * What a route answers. A route starts with one response for every request, and the list of cases
 * appears only once it answers differently on a condition.
 */
export function RuleFields({
  rules,
  path,
  change,
  readOnly,
}: {
  rules: Rule[];
  path: string;
  readOnly: boolean;
  change: (v: Rule[]) => void;
}) {
  const t = useTranslation();
  const [selected, select] = useState(0);
  // The editor below keeps which reply is open, so another case starts it afresh.
  const [revision, setRevision] = useState(0);
  const index = Math.max(0, Math.min(selected, rules.length - 1));
  const rule = rules.at(index);
  const cases = rules.length > 1 || (!!rule && !takesEverything(rule));
  const patch = (fields: Partial<Rule>) =>
    change(rules.map((r, i) => (i === index ? { ...r, ...fields } : r)));
  function choose(at: number) {
    select(at);
    setRevision((n) => n + 1);
  }
  function replace(next: Rule[], at: number) {
    change(next);
    choose(at);
  }
  function conditionText({ field, op, value }: Condition) {
    const { source, name } = parseField(field);
    return [
      t(`api.mock.source.${source}`),
      needsName(source) && (name || '…'),
      symbols[op] ?? t(`api.mock.op.${op as Operator}`),
      needsValue(op) && (value || '…'),
    ]
      .filter(Boolean)
      .join(' ');
  }
  const caseText = (r: Rule, i: number) =>
    takesEverything(r)
      ? t(i ? 'api.mock.otherwise' : 'api.mock.always')
      : (r.conditions ?? [])
          .map(conditionText)
          .join(` ${t(r.any ? 'api.mock.or' : 'api.mock.and')} `);
  if (!rule)
    return (
      <div className="api-mock-rule">
        <p className="api-mock-help">{t('api.mock.noResponse')}</p>
        <button
          type="button"
          className="api-mock-add"
          onClick={() => replace([{ responses: [jsonReply()] }], 0)}
        >
          <Icon name="plus" size={14} />
          {t('api.mock.addReply')}
        </button>
      </div>
    );
  return (
    <div className="api-mock-rule">
      <div className="api-mock-section">
        <h3>{t('api.mock.response')}</h3>
        <button
          type="button"
          className="api-mock-add"
          onClick={() => {
            const added = addCase(rules, path);
            replace(added.rules, added.index);
          }}
        >
          <Icon name="plus" size={14} />
          {t('api.mock.addCase')}
        </button>
      </div>
      {cases && (
        <div className="api-mock-cases">
          <p className="api-mock-help">{t('api.mock.caseHint')}</p>
          <OrderedRows
            label={t('api.mock.cases')}
            selected={index}
            locked={readOnly}
            choose={choose}
            move={(from, to) => replace(moveItem(rules, from, to), to)}
            duplicate={(i) => replace(duplicateItem(rules, i), i + 1)}
            remove={(i) =>
              replace(
                rules.filter((_, j) => j !== i),
                i < index ? index - 1 : index,
              )
            }
            rows={rules.map((r, i) => ({
              name: caseText(r, i),
              content: (
                <>
                  <span className="api-mock-case-text">
                    {caseText(r, i)}
                    {isUnreachable(rules, i) && <small>{t('api.mock.unreachable')}</small>}
                  </span>
                  <span className="api-mock-codes">{statusesOf([r]).join(' · ')}</span>
                </>
              ),
            }))}
          />
        </div>
      )}
      <div className={cases ? 'api-mock-case' : undefined}>
        {cases && <ConditionFields rule={rule} path={path} change={patch} />}
        <ReplyFields key={revision} rule={rule} path={path} readOnly={readOnly} change={patch} />
      </div>
    </div>
  );
}
