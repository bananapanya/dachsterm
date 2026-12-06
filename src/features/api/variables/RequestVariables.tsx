import { useTranslation } from '../../../lib/i18n';
import { Icon } from '../../../components/Icon';
import { RequestRows } from '../request/RequestRows';
import { extractionSources, type Extraction, type RequestData } from '../request/model';
import './variables.css';

export function RequestVariables({
  doc,
  patch,
}: {
  doc: RequestData;
  patch: (d: Partial<RequestData>) => void;
}) {
  const t = useTranslation(),
    rules = doc.extract ?? [];
  function update(i: number, fields: Partial<Extraction>) {
    patch({ extract: rules.map((r, j) => (j === i ? { ...r, ...fields } : r)) });
  }
  return (
    <div className="api-variable-rules">
      {(['variables', 'preRequest'] as const).map((k) => (
        <section key={k}>
          <h3>{t(k === 'variables' ? 'api.vars.request' : 'api.vars.preRequest')}</h3>
          <RequestRows
            kind="variables"
            root=""
            rows={doc[k] ?? []}
            change={(rows) => patch({ [k]: rows })}
          />
        </section>
      ))}
      <section>
        <h3>{t('api.vars.extract')}</h3>
        {rules.map((rule, i) => (
          <div className="api-extract-rule" key={i}>
            <select
              aria-label={t('api.vars.source')}
              value={rule.source}
              onChange={(e) => update(i, { source: e.target.value as Extraction['source'] })}
            >
              {extractionSources
                .filter((k) =>
                  doc.method === 'TCP'
                    ? ['regex', 'field', 'hex'].includes(k)
                    : !['field', 'hex'].includes(k),
                )
                .map((k) => (
                  <option value={k} key={k}>
                    {t(`api.vars.source.${k}`)}
                  </option>
                ))}
            </select>
            <input
              aria-label={t('api.vars.expression')}
              disabled={rule.source === 'status'}
              value={rule.expression}
              title={rule.source === 'xPath' ? t('api.soap.xpath') : undefined}
              placeholder={rule.source === 'hex' ? '0:4' : t('api.vars.expression')}
              onChange={(e) => update(i, { expression: e.target.value })}
            />
            <input
              aria-label={t('api.vars.variable')}
              placeholder={t('api.vars.variable')}
              value={rule.name}
              onChange={(e) => update(i, { name: e.target.value })}
            />
            <select
              aria-label={t('api.vars.scope')}
              value={rule.scope}
              onChange={(e) => update(i, { scope: e.target.value as Extraction['scope'] })}
            >
              {(['runtime', 'environment'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`api.vars.${k}`)}
                </option>
              ))}
            </select>
            <button
              aria-label={t('api.request.removeRow', { row: i + 1 })}
              onClick={() => patch({ extract: rules.filter((_, j) => j !== i) })}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
        <button
          className="api-add-row"
          onClick={() =>
            patch({
              extract: [
                ...rules,
                {
                  source: doc.method === 'TCP' ? 'field' : 'jsonPath',
                  expression: '',
                  name: '',
                  scope: 'runtime',
                },
              ],
            })
          }
        >
          <Icon name="plus" size={14} />
          {t('api.vars.addRule')}
        </button>
      </section>
    </div>
  );
}
