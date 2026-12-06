import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { RuleFields } from './RuleFields';
import { newRoute, type Route, type Rule } from './model';
export function RouteEditor({
  routes,
  change,
  disabled,
  invalid,
}: {
  routes: Route[];
  change(v: Route[]): void;
  disabled: boolean;
  invalid(v: boolean): void;
}) {
  const t = useTranslation();
  const [index, setIndex] = useState(0),
    [raw, setRaw] = useState<string | null>(null),
    [error, setError] = useState(false);
  const route = routes[index];
  const update = (next: Route) => change(routes.map((r, i) => (i === index ? next : r)));
  function select(i: number) {
    setIndex(i);
    setRaw(null);
    setError(false);
    invalid(false);
  }
  return (
    <fieldset disabled={disabled}>
      <label>
        {t('api.mock.routes')}
        <select value={index} disabled={error} onChange={(e) => select(Number(e.target.value))}>
          {routes.map((r, i) => (
            <option key={i} value={i}>
              {r.method} {r.path} {r.soapOperation}
            </option>
          ))}
        </select>
      </label>
      {route && (
        <>
          <label>
            {t('api.request.method')}
            <input
              value={route.method}
              onChange={(e) => update({ ...route, method: e.target.value })}
            />
          </label>
          <label>
            {t('api.mock.route')}
            <input
              value={route.path}
              onChange={(e) => update({ ...route, path: e.target.value })}
            />
          </label>
          <fieldset disabled={error}>
            <RuleFields
              key={index}
              rules={route.rules}
              change={(rules) => {
                update({ ...route, rules });
                setRaw(null);
              }}
            />
          </fieldset>
          <details>
            <summary>{t('api.mock.reply')}</summary>
            <label>
              {t('api.mock.reply')}
              <textarea
                spellCheck={false}
                rows={14}
                value={raw ?? JSON.stringify(route.rules, null, 2)}
                onChange={(e) => {
                  const value = e.target.value;
                  setRaw(value);
                  try {
                    const rules: unknown = JSON.parse(value);
                    if (
                      !Array.isArray(rules) ||
                      !rules.every(
                        (r) =>
                          r &&
                          Array.isArray(r.responses) &&
                          r.responses.every((v: unknown) => v && typeof v === 'object') &&
                          (!r.conditions ||
                            (Array.isArray(r.conditions) &&
                              r.conditions.every((v: unknown) => v && typeof v === 'object'))),
                      )
                    )
                      throw new TypeError();
                    update({ ...route, rules: rules as Rule[] });
                    setError(false);
                    invalid(false);
                  } catch {
                    setError(true);
                    invalid(true);
                  }
                }}
              />
            </label>
          </details>
          <label>
            {t('api.soap.operation')}
            <input
              value={route.soapOperation ?? ''}
              onChange={(e) => update({ ...route, soapOperation: e.target.value })}
            />
          </label>
          {!!route.soapOperation && (
            <>
              <label>
                SOAPAction
                <input
                  value={route.soapAction ?? ''}
                  onChange={(e) => update({ ...route, soapAction: e.target.value })}
                />
              </label>
              <label>
                {t('api.soap.bodyElement')}
                <input
                  value={route.soapBody ?? ''}
                  onChange={(e) => update({ ...route, soapBody: e.target.value })}
                />
              </label>
            </>
          )}
          {!!route.soapOperation && (
            <button
              disabled={error}
              onClick={() => {
                const rule = route.rules[0];
                if (!rule) return;
                const v12 = rule.responses.some((r) =>
                  Object.values(r.headers ?? {}).some((h) => h.includes('application/soap+xml')),
                );
                const ns = v12
                  ? 'http://www.w3.org/2003/05/soap-envelope'
                  : 'http://schemas.xmlsoap.org/soap/envelope/';
                const fault = v12
                  ? '<s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="en">Service error</s:Text></s:Reason>'
                  : '<faultcode>s:Server</faultcode><faultstring>Service error</faultstring>';
                const reply = {
                  status: 500,
                  headers: { 'content-type': v12 ? 'application/soap+xml' : 'text/xml' },
                  body: `<s:Envelope xmlns:s="${ns}"><s:Body><s:Fault>${fault}</s:Fault></s:Body></s:Envelope>`,
                };
                update({
                  ...route,
                  rules: [
                    { ...rule, responses: [...rule.responses, reply] },
                    ...route.rules.slice(1),
                  ],
                });
                setRaw(null);
              }}
            >
              {t('api.soap.addFault')}
            </button>
          )}
          {error && <p role="alert">{t('api.mock.unsigned')}</p>}
        </>
      )}
      <div className="form-actions">
        <button
          disabled={error}
          onClick={() => {
            change([...routes, newRoute()]);
            select(routes.length);
          }}
        >
          {t('api.mock.addRoute')}
        </button>
        {route && (
          <button
            onClick={() => {
              change(routes.filter((_, i) => i !== index));
              select(Math.max(0, index - 1));
            }}
          >
            {t('common.delete')}
          </button>
        )}
      </div>
    </fieldset>
  );
}
