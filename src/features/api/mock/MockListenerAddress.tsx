import { useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import type { Spec } from './model';

export function MockListenerAddress({
  doc,
  path,
  origin,
  disabled,
  setPort,
  openRequest,
}: {
  doc: Spec;
  path: string;
  origin?: string;
  disabled: boolean;
  setPort(port: number): void;
  /** Absent until the service runs, when a request to it can be answered. */
  openRequest?: () => void;
}) {
  const t = useTranslation();
  const [copied, setCopied] = useState('');
  const host = doc.bind === '0.0.0.0' ? '127.0.0.1' : doc.bind === '::' ? '::1' : doc.bind;
  const authority = host.includes(':') ? '[' + host + ']' : host;
  const base = origin ?? (doc.port ? doc.protocol + '://' + authority + ':' + doc.port : '');
  const address = base && base + path;
  return (
    <div className="api-mock-listener-address">
      <label>
        <span>{t('api.mock.port')}</span>
        <input
          type="number"
          min="0"
          max="65535"
          disabled={disabled}
          placeholder={t('api.mock.portAuto')}
          value={doc.port || ''}
          onChange={(event) => setPort(Number(event.target.value))}
        />
      </label>
      <output aria-label={t('api.mock.serviceAddress')} data-known={!!address}>
        {address || t('api.mock.addressOnStart')}
      </output>
      {address && (
        <button
          type="button"
          className="api-mock-icon"
          title={t('api.mock.copyAddress')}
          aria-label={t('api.mock.copyAddress')}
          onClick={() =>
            void navigator.clipboard.writeText(address).then(
              () => setCopied(address),
              // The address stays on screen to be selected by hand.
              () => setCopied(''),
            )
          }
        >
          <Icon name={copied === address ? 'check' : 'copy'} size={14} />
        </button>
      )}
      {openRequest && (
        <button type="button" onClick={openRequest}>
          {t('api.mock.draftFromLog')}
        </button>
      )}
    </div>
  );
}
