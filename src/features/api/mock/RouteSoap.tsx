import { useTranslation } from '../../../lib/i18n';
import type { Reply, Route } from './model';

function faultReply(route: Route): Reply {
  const v12 = route.soapVersion
    ? route.soapVersion === '1.2'
    : route.rules[0].responses.some((r) =>
        Object.values(r.headers ?? {}).some((h) => h.includes('application/soap+xml')),
      );
  const ns = v12
    ? 'http://www.w3.org/2003/05/soap-envelope'
    : 'http://schemas.xmlsoap.org/soap/envelope/';
  const fault = v12
    ? '<s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="en">Service error</s:Text></s:Reason>'
    : '<faultcode>s:Server</faultcode><faultstring>Service error</faultstring>';
  return {
    status: 500,
    headers: { 'content-type': v12 ? 'application/soap+xml' : 'text/xml' },
    body: `<s:Envelope xmlns:s="${ns}"><s:Body><s:Fault>${fault}</s:Fault></s:Body></s:Envelope>`,
  };
}

export function RouteSoap({
  route,
  locked,
  change,
}: {
  route: Route;
  locked: boolean;
  change: (route: Route) => void;
}) {
  const t = useTranslation();
  const field = (
    label: string,
    key: 'soapOperation' | 'soapNamespace' | 'soapAction' | 'soapBody',
  ) => (
    <label>
      <span>{label}</span>
      <input
        spellCheck={false}
        value={route[key] ?? ''}
        onChange={(event) => change({ ...route, [key]: event.target.value })}
      />
    </label>
  );
  return (
    <details>
      <summary>{t('api.soap.operation')}</summary>
      <div className="api-mock-behavior">
        {field(t('api.soap.operation'), 'soapOperation')}
        {!!route.soapOperation && (
          <>
            {field('SOAPAction', 'soapAction')}
            {field(t('api.soap.bodyElement'), 'soapBody')}
            {route.soapVersion && field(t('api.mock.soapNamespace'), 'soapNamespace')}
          </>
        )}
      </div>
      {!!route.soapOperation && (
        <div className="api-mock-line">
          {route.soapVersion && (
            <>
              <span>
                {t('api.soap.version')} · {route.soapVersion}
              </span>
              <label className="api-mock-check">
                <input
                  type="checkbox"
                  checked={!!route.soapActionRequired}
                  onChange={(event) =>
                    change({ ...route, soapActionRequired: event.target.checked })
                  }
                />
                {t('api.mock.soapActionRequired')}
              </label>
            </>
          )}
          <button
            type="button"
            disabled={locked || !route.rules.length}
            onClick={() => {
              const [rule, ...rest] = route.rules;
              const responses = [...rule.responses, faultReply(route)];
              change({ ...route, rules: [{ ...rule, responses }, ...rest] });
            }}
          >
            {t('api.soap.addFault')}
          </button>
        </div>
      )}
    </details>
  );
}
