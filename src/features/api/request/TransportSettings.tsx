import { useTranslation } from '../../../lib/i18n';
import type { RequestProxy, Settings } from './model';

export function TransportSettings({
  settings,
  remote,
  update,
}: {
  settings: Settings;
  remote: boolean;
  update: (settings: Settings) => void;
}) {
  const t = useTranslation();
  const proxy = settings.proxy;
  const setProxy = (fields: Partial<RequestProxy>) => {
    if (proxy) update({ ...settings, proxy: { ...proxy, ...fields } });
  };
  return (
    <>
      <label>
        {t('api.transport.version')}
        <select
          value={settings.httpVersion ?? 'auto'}
          onChange={(e) =>
            update({ ...settings, httpVersion: e.target.value === 'http1' ? 'http1' : 'auto' })
          }
        >
          <option value="auto">{t('api.transport.auto')}</option>
          <option value="http1">HTTP/1.1</option>
        </select>
      </label>
      <label className="api-check">
        <span>{t('api.transport.compression')}</span>
        <input
          className="switch"
          type="checkbox"
          checked={settings.compression !== false}
          onChange={(e) => update({ ...settings, compression: e.target.checked })}
        />
      </label>
      {remote ? (
        <p>{t('api.transport.sshDirect')}</p>
      ) : (
        <>
          <label>
            {t('api.transport.proxy')}
            <select
              value={proxy?.kind ?? ''}
              onChange={(e) => {
                const kind = e.target.value;
                if (kind === 'http' || kind === 'socks5') {
                  update({
                    ...settings,
                    proxy: { host: '', port: kind === 'http' ? 8080 : 1080, ...proxy, kind },
                  });
                } else {
                  const next = { ...settings };
                  delete next.proxy;
                  update(next);
                }
              }}
            >
              <option value="">{t('api.transport.direct')}</option>
              <option value="http">HTTP CONNECT</option>
              <option value="socks5">SOCKS5</option>
            </select>
          </label>
          {proxy && (
            <>
              <label>
                {t('api.transport.host')}
                <input
                  value={proxy.host}
                  spellCheck={false}
                  onChange={(e) => setProxy({ host: e.target.value })}
                />
              </label>
              <label>
                {t('api.transport.port')}
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={proxy.port}
                  onChange={(e) => {
                    if (e.target.validity.valid && e.target.value)
                      setProxy({ port: e.target.valueAsNumber });
                  }}
                />
              </label>
              <label>
                {t('api.transport.username')}
                <input
                  value={proxy.username ?? ''}
                  onChange={(e) => setProxy({ username: e.target.value })}
                />
              </label>
              <label>
                {t('api.transport.password')}
                <input
                  value={proxy.password ?? ''}
                  autoComplete="off"
                  placeholder="{{proxyPassword}}"
                  onChange={(e) => setProxy({ password: e.target.value })}
                />
              </label>
            </>
          )}
        </>
      )}
    </>
  );
}
