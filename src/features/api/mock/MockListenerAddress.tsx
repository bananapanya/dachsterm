import { useTranslation } from '../../../lib/i18n';
import type { Spec } from './model';

export function MockListenerAddress({
  doc,
  path,
  origin,
  disabled,
  setPort,
}: {
  doc: Spec;
  path: string;
  origin?: string;
  disabled: boolean;
  setPort(port: number): void;
}) {
  const t = useTranslation();
  const host = doc.bind === '0.0.0.0' ? '127.0.0.1' : doc.bind === '::' ? '::1' : doc.bind;
  const authority = host.includes(':') ? '[' + host + ']' : host;
  const base = origin ?? (doc.port ? doc.protocol + '://' + authority + ':' + doc.port : '');
  return (
    <div className="api-mock-listener-address">
      <label>
        {t('api.mock.port')}
        <input
          type="number"
          min="0"
          max="65535"
          disabled={disabled}
          value={doc.port}
          onChange={(event) => setPort(Number(event.target.value))}
        />
      </label>
      <output aria-label={t('api.mock.serviceAddress')}>
        {base ? base + path : doc.protocol + '://' + authority + ' · ' + t('api.mock.autoPort')}
      </output>
    </div>
  );
}
