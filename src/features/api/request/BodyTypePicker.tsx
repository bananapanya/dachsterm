import { useId } from 'react';
import { useTranslation } from '../../../lib/i18n';
import type { BodyKind } from './model';

export function BodyTypePicker({
  type,
  change,
}: {
  type: BodyKind | 'soap';
  change: (value: BodyKind | 'soap') => void;
}) {
  const t = useTranslation();
  const group = useId();
  const raw = type === 'json' || type === 'xml' || type === 'text';
  return (
    <div className="api-body-kinds" role="radiogroup" aria-label={t('api.request.bodyType')}>
      {(['none', 'multipart', 'form', 'raw', 'binary', 'soap'] as const).map((choice) => (
        <label key={choice}>
          <input
            name={group}
            type="radio"
            checked={choice === 'raw' ? raw : type === choice}
            onChange={() => change(choice === 'raw' ? 'json' : choice)}
          />
          {choice === 'raw'
            ? 'Raw'
            : choice === 'soap'
              ? 'SOAP'
              : t(('api.request.' + choice) as 'api.request.none')}
        </label>
      ))}
      {raw && (
        <select
          aria-label={t('api.request.rawFormat')}
          value={type}
          onChange={(e) => change(e.target.value as BodyKind)}
        >
          {(['json', 'xml', 'text'] as const).map((kind) => (
            <option key={kind} value={kind}>
              {t(('api.request.' + kind) as 'api.request.json')}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
