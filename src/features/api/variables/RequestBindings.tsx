import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { privateField, type RequestData } from '../request/model';
import { useBindingRows } from './useBindingRows';

export function RequestBindings({
  doc,
  original,
  patch,
}: {
  doc: RequestData;
  original?: RequestData;
  patch: (fields: Partial<RequestData>) => void;
}) {
  const t = useTranslation();
  const { rows, edit, setPhase, remove } = useBindingRows(doc, original, patch);
  return (
    <div className="api-entry-rows api-request-bindings" data-kind="variables">
      <table className="api-entry-table" aria-label={t('api.vars.request')}>
        <colgroup>
          <col className="api-entry-check-col" />
          <col className="api-entry-key-col" />
          <col />
          <col className="api-binding-phase-col" />
          <col className="api-entry-description-col" />
          <col className="api-entry-remove-col" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">{t('api.request.enabled')}</span>
            </th>
            <th scope="col">{t('api.vars.variable')}</th>
            <th scope="col">{t('api.request.value')}</th>
            <th scope="col">{t('api.vars.applyAt')}</th>
            <th scope="col">{t('api.request.description')}</th>
            <th scope="col">
              <span className="sr-only">{t('common.delete')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ phase, row }, i) => {
            const pending = i === rows.length - 1;
            const label = { row: i + 1 };
            return (
              <tr key={i} className="api-entry-row" data-disabled={row.enabled === false}>
                <td>
                  {!pending && (
                    <input
                      type="checkbox"
                      aria-label={t('api.request.enableRow', label)}
                      checked={row.enabled !== false}
                      onChange={(e) => edit(i, { enabled: e.target.checked })}
                    />
                  )}
                </td>
                <td>
                  <span className="api-binding-label" aria-hidden="true">
                    {t('api.vars.variable')}
                  </span>
                  <input
                    aria-label={t('api.request.rowName', label)}
                    placeholder={t('api.vars.variable')}
                    spellCheck={false}
                    value={row.name}
                    onChange={(e) => edit(i, { name: e.target.value })}
                  />
                </td>
                <td>
                  <span className="api-binding-label" aria-hidden="true">
                    {t('api.request.value')}
                  </span>
                  <input
                    aria-label={t('api.request.rowValue', label)}
                    placeholder={t('api.request.value')}
                    type={privateField(row.name) ? 'password' : 'text'}
                    autoComplete="off"
                    spellCheck={false}
                    value={row.value}
                    onChange={(e) => edit(i, { value: e.target.value })}
                  />
                </td>
                <td>
                  <span className="api-binding-label" aria-hidden="true">
                    {t('api.vars.applyAt')}
                  </span>
                  <select
                    aria-label={t('api.vars.rowApplyAt', label)}
                    value={phase}
                    onChange={(e) =>
                      setPhase(i, e.target.value === 'preRequest' ? 'preRequest' : 'variables')
                    }
                  >
                    <option value="variables">{t('api.vars.request')}</option>
                    <option value="preRequest">{t('api.vars.beforeSend')}</option>
                  </select>
                </td>
                <td>
                  <span className="api-binding-label" aria-hidden="true">
                    {t('api.request.description')}
                  </span>
                  <input
                    aria-label={t('api.request.rowDescription', label)}
                    placeholder={t('api.request.description')}
                    value={row.description ?? ''}
                    onChange={(e) => edit(i, { description: e.target.value })}
                  />
                </td>
                <td>
                  {!pending && (
                    <button
                      type="button"
                      className="api-row-remove"
                      aria-label={t('api.request.removeRow', label)}
                      title={t('common.delete')}
                      onClick={() => remove(i)}
                    >
                      <Icon name="close" size={13} />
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
