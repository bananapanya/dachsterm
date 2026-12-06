import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { effectiveAuth, type Auth } from './model';
import { OAuthFields } from './OAuthFields';
import type { RequestFieldsProps as Props } from './RequestFields';
export function AuthFields({
  doc,
  base,
  secret,
  setSecret,
  patch,
  refreshToken,
  tokenExpiry,
  canRefresh,
  environment,
}: Props) {
  const t = useTranslation();
  const [show, setShow] = useState(false);
  const auth = doc.auth ?? { type: 'inherit' };
  const effective = effectiveAuth(doc, base.inheritedAuth);
  return (
    <div className="api-fields">
      <label>
        {t('api.request.authType')}
        <select
          value={auth.type}
          onChange={(e) => {
            setShow(false);
            setSecret('');
            patch({ auth: { type: e.target.value as Auth['type'] } });
          }}
        >
          {(['inherit', 'none', 'basic', 'bearer', 'apiKey', 'digest', 'oauth2'] as const).map(
            (v) => (
              <option value={v} key={v}>
                {t(`api.request.${v}`)}
              </option>
            ),
          )}
        </select>
      </label>
      {auth.type === 'inherit' && (
        <p className="api-muted">
          {t('api.request.inheritedAuth', { name: t(`api.request.${effective.type}`) })}
        </p>
      )}
      {(auth.type === 'basic' || auth.type === 'digest') && (
        <label>
          {t('api.request.username')}
          <input
            value={auth.username ?? ''}
            onChange={(e) => patch({ auth: { ...auth, username: e.target.value } })}
          />
        </label>
      )}
      {auth.type === 'apiKey' && (
        <>
          <label>
            {t('api.request.keyName')}
            <input
              value={auth.name ?? ''}
              onChange={(e) => patch({ auth: { ...auth, name: e.target.value } })}
            />
          </label>
          <label>
            {t('api.request.keyLocation')}
            <select
              value={auth.location ?? 'header'}
              onChange={(e) =>
                patch({ auth: { ...auth, location: e.target.value as 'header' | 'query' } })
              }
            >
              <option value="header">{t('api.request.headers')}</option>
              <option value="query">{t('api.request.params')}</option>
            </select>
          </label>
        </>
      )}
      {effective.type === 'oauth2' && (
        <OAuthFields
          auth={auth}
          change={(auth) => patch({ auth })}
          refresh={refreshToken}
          expiry={tokenExpiry}
          canRefresh={canRefresh}
          canSave={!!environment}
        />
      )}
      {['bearer', 'basic', 'apiKey', 'digest', 'oauth2'].includes(effective.type) && (
        <>
          {auth.type !== 'inherit' && (
            <label>
              {t('api.vars.authTemplate')}
              <input
                value={auth.secret ?? auth.token ?? auth.password ?? auth.value ?? ''}
                placeholder="{{token}}"
                onChange={(e) => {
                  const next = { ...auth, secret: e.target.value };
                  delete next.token;
                  delete next.password;
                  delete next.value;
                  patch({ auth: next });
                }}
              />
            </label>
          )}
          <label>
            {t(
              effective.type === 'oauth2'
                ? 'api.oauth.clientSecret'
                : effective.type === 'basic' || effective.type === 'digest'
                  ? 'api.request.password'
                  : effective.type === 'bearer'
                    ? 'api.request.token'
                    : 'api.request.keyValue',
            )}
            <input
              type={show ? 'text' : 'password'}
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          <label className="api-check">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
            {t('api.request.showSecret')}
          </label>
          <p className="api-muted">{t('api.request.temporarySecret')}</p>
        </>
      )}
    </div>
  );
}
