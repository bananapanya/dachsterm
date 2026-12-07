import { useState } from 'react';
import { Icon } from '../../../components/Icon';
import { SuggestInput } from '../../../components/SuggestInput';
import { useTranslation } from '../../../lib/i18n';

const names = [
  'Access-Control-Allow-Origin',
  'Cache-Control',
  'Content-Disposition',
  'ETag',
  'Location',
  'Retry-After',
  'X-Request-Id',
];

/**
 * The rows are kept here as well: a header is saved under its name, so a row whose name is empty
 * or being retyped would disappear from under the cursor.
 */
export function ReplyHeaders({
  initial,
  change,
}: {
  initial: readonly (readonly [string, string])[];
  change: (headers: (readonly [string, string])[]) => void;
}) {
  const t = useTranslation();
  const [rows, setRows] = useState(() => [...initial]);
  function update(next: (readonly [string, string])[]) {
    setRows(next);
    change(next);
  }
  const edit = (index: number, row: readonly [string, string]) =>
    update(index === rows.length ? [...rows, row] : rows.map((r, i) => (i === index ? row : r)));
  return (
    <div className="api-mock-headers">
      {[...rows, ['', ''] as const].map(([name, value], i) => (
        <div key={i} className="api-mock-header">
          <SuggestInput
            aria-label={t('api.request.rowName', { row: i + 1 })}
            placeholder={t('api.request.key')}
            spellCheck={false}
            options={names}
            value={name}
            onValue={(next) => edit(i, [next, value])}
          />
          <input
            aria-label={t('api.request.rowValue', { row: i + 1 })}
            placeholder={t('api.request.value')}
            spellCheck={false}
            value={value}
            onChange={(event) => edit(i, [name, event.target.value])}
          />
          {i < rows.length && (
            <button
              type="button"
              className="api-mock-icon"
              title={t('common.delete')}
              aria-label={t('api.request.removeRow', { row: i + 1 })}
              onClick={() => update(rows.filter((_, j) => j !== i))}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
