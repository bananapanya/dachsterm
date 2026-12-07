import { useTranslation } from '../../../lib/i18n';
import { Icon } from '../../../components/Icon';
import { RequestRows } from '../request/RequestRows';
import { extractionSources, type Extraction, type RequestData } from '../request/model';
import { useEditableRows } from '../request/useEditableRows';
import './variables.css';

type DraftExtraction = Omit<Extraction, 'source'> & { source: Extraction['source'] | '' };
const empty: DraftExtraction = { source: '', expression: '', name: '', scope: 'runtime' };
function configured(rule: DraftExtraction): rule is Extraction {
  return (
    !!rule.source && !!rule.name.trim() && (rule.source === 'status' || rule.expression !== '')
  );
}

export function RequestVariables({
  doc,
  patch,
  original,
}: {
  doc: RequestData;
  original?: RequestData;
  patch: (d: Partial<RequestData>) => void;
}) {
  const t = useTranslation();
  const {
    rows: rules,
    edit: update,
    remove,
    isBlank,
  } = useEditableRows(
    doc.extract ?? [],
    empty,
    configured,
    (extract) => patch({ extract: extract.length || original?.extract ? extract : undefined }),
    'extract',
  );
  return (
    <div className="api-variable-rules">
      {(['variables', 'preRequest'] as const).map((k) => (
        <section key={k}>
          <h3>{t(k === 'variables' ? 'api.vars.request' : 'api.vars.preRequest')}</h3>
          <RequestRows
            kind="variables"
            rowKey={k}
            root=""
            rows={doc[k] ?? []}
            change={(rows) => patch({ [k]: rows.length || original?.[k] ? rows : undefined })}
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
              onChange={(e) => update(i, { source: e.target.value as DraftExtraction['source'] })}
            >
              <option value="">{t('api.vars.notSelected')}</option>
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
              disabled={isBlank(i)}
              onClick={() => remove(i)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
