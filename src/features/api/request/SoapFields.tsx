import { useTranslation } from '../../../lib/i18n';
import type { RequestData, Soap } from './model';
export const envelopes = {
  '1.1': 'http://schemas.xmlsoap.org/soap/envelope/',
  '1.2': 'http://www.w3.org/2003/05/soap-envelope',
};
export function soapTemplate() {
  return `<soap:Envelope xmlns:soap="${envelopes['1.1']}">\n  <soap:Header/>\n  <soap:Body/>\n</soap:Envelope>`;
}
type Tab = 'envelope' | 'headers' | 'security';
export function SoapFields({
  soap,
  tab,
  setTab,
  patch,
  text,
}: {
  soap: Soap;
  tab: Tab;
  setTab: (t: Tab) => void;
  patch: (d: Partial<RequestData>) => void;
  text: string;
}) {
  const t = useTranslation(),
    set = (v: Partial<Soap>) => patch({ soap: { ...soap, ...v } });
  return (
    <div className="api-soap-fields">
      <div className="api-soap-options">
        <label>
          {t('api.soap.version')}
          <select
            value={soap.version}
            onChange={(e) => {
              const version = e.target.value as Soap['version'];
              patch({
                soap: { ...soap, version },
                body: {
                  type: 'xml',
                  text: text.replaceAll(envelopes[soap.version], envelopes[version]),
                },
              });
            }}
          >
            <option>1.1</option>
            <option>1.2</option>
          </select>
        </label>
        <label>
          SOAPAction
          <input value={soap.action} onChange={(e) => set({ action: e.target.value })} />
        </label>
      </div>
      <nav className="api-section-tabs">
        {(['envelope', 'headers', 'security'] as const).map((k) => (
          <button aria-pressed={k === tab} key={k} onClick={() => setTab(k)}>
            {t(`api.soap.${k}`)}
          </button>
        ))}
      </nav>
      {tab === 'security' && (
        <div className="api-fields">
          <label>
            UsernameToken
            <select
              value={soap.security ?? 'none'}
              onChange={(e) => set({ security: e.target.value as Soap['security'] })}
            >
              <option value="none">{t('api.request.none')}</option>
              <option value="text">PasswordText</option>
              <option value="digest">PasswordDigest</option>
            </select>
          </label>
          {soap.security && soap.security !== 'none' && (
            <>
              <label>
                {t('api.request.username')}
                <input
                  value={soap.username ?? ''}
                  onChange={(e) => set({ username: e.target.value })}
                />
              </label>
              <label>
                {t('api.soap.passwordVariable')}
                <input
                  value={soap.passwordVariable ?? ''}
                  onChange={(e) => set({ passwordVariable: e.target.value })}
                />
              </label>
            </>
          )}
          <label>
            <input
              type="checkbox"
              checked={soap.timestamp ?? false}
              onChange={(e) => set({ timestamp: e.target.checked })}
            />
            Timestamp
          </label>
        </div>
      )}
    </div>
  );
}
