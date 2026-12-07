import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { useEditableRows } from '../request/useEditableRows';
import type { Rule } from './model';

const blank: Rule = { kind: 'regex', field: '', pattern: '', mode: 'text', value: '' };
const configured = (r: Rule): r is Rule => !!r.pattern && (r.kind !== 'field' || !!r.field.trim());
export function TcpMockRules({
  rules,
  edit,
  locked,
}: {
  rules: Rule[];
  edit(rules: Rule[]): void;
  locked: boolean;
}) {
  const t = useTranslation();
  const {
    rows,
    edit: patch,
    remove,
    isBlank,
  } = useEditableRows(rules, blank, configured, edit, 'tcp.responseRules');
  return (
    <div className="tcp-mock-rules">
      {locked && !rules.length && <p>{t('api.tcp.noAutoReply')}</p>}
      {(locked ? rules : rows).map((r, i) => (
        <section className="tcp-mock-rule" key={i}>
          <header className="tcp-panel-heading">
            <h4>{t(isBlank(i) ? 'api.tcp.newRule' : 'api.tcp.ruleNumber', { n: i + 1 })}</h4>
            {!locked && !isBlank(i) && (
              <button type="button" aria-label={t('common.delete')} onClick={() => remove(i)}>
                <Icon name="close" size={14} />
              </button>
            )}
          </header>
          <div className="tcp-rule-pair">
            <label>
              {t('api.tcp.condition')}
              <select
                value={r.kind}
                onChange={(e) => patch(i, { kind: e.target.value as Rule['kind'] })}
              >
                {(['regex', 'hex', 'field'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`api.tcp.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            {r.kind === 'field' && (
              <label>
                {t('api.tcp.field')}
                <input value={r.field} onChange={(e) => patch(i, { field: e.target.value })} />
              </label>
            )}
            <label>
              {t('api.tcp.pattern')}
              <input
                placeholder={
                  r.kind === 'regex' ? '^PING$' : r.kind === 'hex' ? '50494E47' : undefined
                }
                value={r.pattern}
                onChange={(e) => patch(i, { pattern: e.target.value })}
              />
            </label>
          </div>
          <div className="tcp-rule-pair">
            <label>
              {t('api.tcp.replyFormat')}
              <select
                value={r.mode}
                onChange={(e) => patch(i, { mode: e.target.value as Rule['mode'] })}
              >
                {(['text', 'hex', 'layout'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`api.tcp.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('api.tcp.reply')}
              <textarea
                rows={2}
                spellCheck={false}
                value={typeof r.value === 'string' ? r.value : JSON.stringify(r.value)}
                onChange={(e) => patch(i, { value: e.target.value })}
              />
            </label>
          </div>
        </section>
      ))}
    </div>
  );
}
