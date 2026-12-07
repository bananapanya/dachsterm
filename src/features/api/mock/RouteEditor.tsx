import { useState, type ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { Icon } from '../../../components/Icon';
import { MethodPicker } from '../request/RequestControls';
import { RouteList } from './RouteList';
import { RuleFields } from './RuleFields';
import { newRoute, type Route, type Rule } from './model';
export function RouteEditor({
  routes,
  change,
  disabled,
  invalid,
  listener,
}: {
  listener?: (path: string) => ReactNode;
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
    <fieldset className="api-mock-workbench">
      {listener?.(route?.path ?? '')}
      <aside className="api-mock-index">
        <RouteList
          routes={routes}
          selected={index}
          locked={error || disabled}
          lockSelection={error}
          choose={select}
          move={(from, to) => {
            if (from === to || to < 0 || to >= routes.length) return;
            const next = routes.slice();
            next.splice(to, 0, ...next.splice(from, 1));
            change(next);
            select(to);
          }}
        >
          <button
            disabled={error || disabled}
            onClick={() => {
              change([...routes, newRoute()]);
              select(routes.length);
            }}
          >
            <Icon name="plus" size={14} />
            {t('api.mock.addRoute')}
          </button>
          {route && (
            <button
              aria-label={t('common.delete')}
              title={t('common.delete')}
              disabled={disabled || error}
              onClick={() => {
                change(routes.filter((_, i) => i !== index));
                select(Math.max(0, index - 1));
              }}
            >
              <Icon name="trash" size={14} />
            </button>
          )}
        </RouteList>
      </aside>
      <fieldset disabled={disabled} className="api-mock-inspector">
        {route && (
          <>
            <div className="api-mock-endpoint">
              <MethodPicker
                value={route.method}
                change={(method) => update({ ...route, method })}
              />
              <label>
                <span className="sr-only">{t('api.mock.route')}</span>
                <input
                  value={route.path}
                  spellCheck={false}
                  onChange={(e) => update({ ...route, path: e.target.value })}
                />
              </label>
            </div>
            <fieldset disabled={error}>
              <RuleFields
                key={index}
                readOnly={disabled || error}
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
            <details className="api-mock-extra">
              <summary>{t('api.soap.operation')}</summary>
              <label>
                {t('api.soap.operation')}
                <input
                  value={route.soapOperation ?? ''}
                  onChange={(e) => update({ ...route, soapOperation: e.target.value })}
                />
              </label>
              {!!route.soapOperation && (
                <>
                  {route.soapVersion && (
                    <>
                      <span>
                        {t('api.soap.version')} · {route.soapVersion}
                      </span>
                      <label>
                        {t('api.mock.soapNamespace')}
                        <input
                          value={route.soapNamespace ?? ''}
                          onChange={(e) => update({ ...route, soapNamespace: e.target.value })}
                        />
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={!!route.soapActionRequired}
                          onChange={(e) =>
                            update({ ...route, soapActionRequired: e.target.checked })
                          }
                        />
                        {t('api.mock.soapActionRequired')}
                      </label>
                    </>
                  )}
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
                    const v12 = route.soapVersion
                      ? route.soapVersion === '1.2'
                      : rule.responses.some((r) =>
                          Object.values(r.headers ?? {}).some((h) =>
                            h.includes('application/soap+xml'),
                          ),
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
            </details>
            {error && <p role="alert">{t('api.mock.unsigned')}</p>}
          </>
        )}
      </fieldset>
    </fieldset>
  );
}
