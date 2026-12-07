import type { ReactNode } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { extractionSources, type Extraction, type RequestData } from '../request/model';
import { useEditableRows } from '../request/useEditableRows';
import './responseExtractions.css';

type DraftExtraction = Omit<Extraction, 'source'> & { source: Extraction['source'] | '' };
const empty: DraftExtraction = { source: '', expression: '', name: '', scope: 'runtime' };
const examples = {
  jsonPath: '$.order.id',
  xPath: '/order/id/text()',
  header: 'X-Request-Id',
  cookie: 'sessionId',
  regex: 'id=(\\d+)',
  field: '/order/id',
  hex: '0:4',
};

function configured(rule: DraftExtraction): rule is Extraction {
  return (
    !!rule.source && !!rule.name.trim() && (rule.source === 'status' || rule.expression !== '')
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <td>
      <span className="api-extraction-label" aria-hidden="true">
        {label}
      </span>
      {children}
    </td>
  );
}

export function ResponseExtractions({
  doc,
  original,
  patch,
}: {
  doc: RequestData;
  original?: RequestData;
  patch: (fields: Partial<RequestData>) => void;
}) {
  const t = useTranslation();
  const { rows, edit, remove } = useEditableRows(
    doc.extract ?? [],
    empty,
    configured,
    (extract) => patch({ extract: extract.length || original?.extract ? extract : undefined }),
    'extract',
  );
  const sources = extractionSources.filter((source) =>
    doc.method === 'TCP'
      ? ['regex', 'field', 'hex'].includes(source)
      : source !== 'field' && source !== 'hex',
  );
  const sourceLabel = t('api.vars.extractSource');
  const expressionLabel = t('api.vars.extractExpression');
  const variableLabel = t('api.vars.extractVariable');
  const scopeLabel = t('api.vars.scope');
  return (
    <div className="api-extraction-editor">
      <table className="api-entry-table" aria-label={t('api.vars.extract')}>
        <colgroup>
          <col className="api-extraction-source-col" />
          <col />
          <col className="api-extraction-variable-col" />
          <col className="api-extraction-scope-col" />
          <col className="api-entry-remove-col" />
        </colgroup>
        <thead>
          <tr>
            {[sourceLabel, expressionLabel, variableLabel, scopeLabel].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
            <th scope="col">
              <span className="sr-only">{t('common.delete')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((rule, i) => {
            const noPath = rule.source === 'status';
            const placeholder =
              rule.source === 'status'
                ? t('api.vars.noExpression')
                : rule.source
                  ? examples[rule.source]
                  : expressionLabel;
            const hasInput =
              rule.source || rule.expression || rule.name || rule.scope !== 'runtime';
            return (
              <tr key={i} className="api-entry-row">
                <Cell label={sourceLabel}>
                  <select
                    aria-label={t('api.vars.source')}
                    value={rule.source}
                    onChange={(e) =>
                      edit(i, { source: e.target.value as DraftExtraction['source'] })
                    }
                  >
                    <option value="">{t('api.vars.chooseSource')}</option>
                    {sources.map((source) => (
                      <option value={source} key={source}>
                        {t(`api.vars.source.${source}`)}
                      </option>
                    ))}
                  </select>
                </Cell>
                <Cell label={expressionLabel}>
                  <input
                    aria-label={t('api.vars.expression')}
                    value={noPath ? '' : rule.expression}
                    disabled={noPath}
                    placeholder={placeholder}
                    title={rule.source === 'xPath' ? t('api.soap.xpath') : undefined}
                    spellCheck={false}
                    onChange={(e) => edit(i, { expression: e.target.value })}
                  />
                </Cell>
                <Cell label={variableLabel}>
                  <input
                    aria-label={t('api.vars.variable')}
                    value={rule.name}
                    placeholder="orderId"
                    spellCheck={false}
                    onChange={(e) => edit(i, { name: e.target.value })}
                  />
                </Cell>
                <Cell label={scopeLabel}>
                  <select
                    aria-label={scopeLabel}
                    value={rule.scope}
                    onChange={(e) => edit(i, { scope: e.target.value as Extraction['scope'] })}
                  >
                    {(['runtime', 'environment'] as const).map((scope) => (
                      <option key={scope} value={scope}>
                        {t(`api.vars.${scope}`)}
                      </option>
                    ))}
                  </select>
                </Cell>
                <td className="api-extraction-remove">
                  {hasInput && (
                    <button
                      type="button"
                      className="api-row-remove"
                      aria-label={t('api.request.removeRow', { row: i + 1 })}
                      onClick={() => remove(i)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
