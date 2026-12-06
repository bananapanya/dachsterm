import { useEffect, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import type { Auth } from './model';

export function OAuthFields({
  auth,
  change,
  refresh,
  expiry,
  canRefresh,
  canSave,
}: {
  auth: Auth;
  change: (auth: Auth) => void;
  refresh: (name: string) => void;
  expiry?: number | null;
  canRefresh: boolean;
  canSave: boolean;
}) {
  const t = useTranslation();
  const [name, setName] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expiry) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [expiry]);
  const form = (key: 'clientId' | 'tokenUrl' | 'scope' | 'username' | 'resourcePassword') => (
    <label key={key}>
      {t(`api.oauth.${key}`)}
      <input
        autoComplete="off"
        type={key === 'resourcePassword' ? 'password' : 'text'}
        spellCheck={false}
        value={auth[key] ?? ''}
        placeholder={key === 'resourcePassword' ? '{{password}}' : undefined}
        onChange={(e) => change({ ...auth, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <>
      {auth.type === 'oauth2' && (
        <>
          <label>
            {t('api.oauth.grant')}
            <select
              value={auth.grant ?? 'clientCredentials'}
              onChange={(e) => change({ ...auth, grant: e.target.value as Auth['grant'] })}
            >
              <option value="clientCredentials">Client credentials</option>
              <option value="password">Password</option>
            </select>
          </label>
          {form('tokenUrl')}
          {form('clientId')}
          {form('scope')}
          {auth.grant === 'password' && (
            <>
              {form('username')}
              {form('resourcePassword')}
            </>
          )}
        </>
      )}
      {expiry !== undefined && (
        <small>
          {expiry === null
            ? t('api.oauth.noExpiry')
            : t('api.oauth.remaining', { seconds: Math.max(0, Math.ceil((expiry - now) / 1000)) })}
        </small>
      )}
      {canSave && (
        <label>
          {t('api.oauth.saveAs')}
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <button
        type="button"
        disabled={!canRefresh}
        onClick={() => refresh(canSave ? name.trim() : '')}
      >
        {t('api.oauth.refresh')}
      </button>
    </>
  );
}
