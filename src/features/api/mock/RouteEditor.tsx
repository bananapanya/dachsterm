import { useState, type ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { Icon } from '../../../components/Icon';
import { MethodPicker } from '../request/RequestControls';
import { newRoute, type Route } from './model';
import { OrderedRows } from './OrderedRows';
import { RouteSoap } from './RouteSoap';
import { RuleFields } from './RuleFields';
import { duplicateItem, moveItem, statusesOf } from './ruleOrder';
import { RulesJson } from './RulesJson';
import './mockRules.css';

/** SOAP is posted, so other methods show its settings only when they already have some. */
const mayBeSoap = (route: Route) =>
  route.method === 'POST' || route.method === '*' || !!route.soapOperation;

export function RouteEditor({
  routes,
  change,
  disabled,
  invalid,
  listener,
}: {
  listener?: (route?: Route) => ReactNode;
  routes: Route[];
  change(v: Route[]): void;
  disabled: boolean;
  invalid(v: boolean): void;
}) {
  const t = useTranslation();
  const [index, setIndex] = useState(0),
    [raw, setRaw] = useState<string | null>(null),
    [error, setError] = useState(false),
    // The form starts afresh for another route and for rules replaced from outside it.
    [revision, setRevision] = useState(0);
  const route = routes.at(index);
  const update = (next: Route) => change(routes.map((r, i) => (i === index ? next : r)));
  function select(i: number) {
    setIndex(i);
    setRaw(null);
    setError(false);
    setRevision((n) => n + 1);
    invalid(false);
  }
  return (
    <div className="api-mock-workbench">
      {listener?.(route)}
      <aside className="api-mock-index">
        <h3>{t('api.mock.routes')}</h3>
        <OrderedRows
          label={t('api.mock.routes')}
          selected={index}
          locked={error || disabled}
          lockSelection={error}
          choose={select}
          move={(from, to) => {
            change(moveItem(routes, from, to));
            select(to);
          }}
          duplicate={(i) => {
            change(duplicateItem(routes, i));
            select(i + 1);
          }}
          remove={(i) => {
            change(routes.filter((_, j) => j !== i));
            select(Math.max(0, i <= index ? index - 1 : index));
          }}
          rows={routes.map((r) => ({
            name: r.method + ' ' + r.path,
            content: (
              <>
                <span className="api-method" data-method={r.method}>
                  {r.method}
                </span>
                <span className="api-mock-route-path" title={r.path}>
                  {r.path}
                  {r.soapOperation && ' ' + r.soapOperation}
                  {r.soapVersion && ' · SOAP ' + r.soapVersion}
                </span>
                <span className="api-mock-codes">
                  {statusesOf(r.rules).slice(0, 3).join(' · ')}
                </span>
              </>
            ),
          }))}
        />
        <button
          type="button"
          className="api-mock-add"
          disabled={error || disabled}
          onClick={() => {
            change([...routes, newRoute()]);
            select(routes.length);
          }}
        >
          <Icon name="plus" size={14} />
          {t('api.mock.addRoute')}
        </button>
      </aside>
      <fieldset disabled={disabled} className="api-mock-inspector">
        {!route && <p className="api-mock-help">{t('api.mock.noRoutes')}</p>}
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
                  placeholder="/orders/:id"
                  spellCheck={false}
                  onChange={(e) => update({ ...route, path: e.target.value })}
                />
              </label>
            </div>
            <p className="api-mock-help">{t('api.mock.pathHint')}</p>
            <fieldset disabled={error}>
              <RuleFields
                key={revision}
                path={route.path}
                readOnly={disabled || error}
                rules={route.rules}
                change={(rules) => {
                  update({ ...route, rules });
                  setRaw(null);
                }}
              />
            </fieldset>
            <div className="api-mock-advanced">
              <RulesJson
                rules={route.rules}
                draft={raw}
                change={(text, rules) => {
                  setRaw(text);
                  setError(!rules);
                  invalid(!rules);
                  if (!rules) return;
                  update({ ...route, rules });
                  setRevision((n) => n + 1);
                }}
              />
              {mayBeSoap(route) && (
                <RouteSoap
                  route={route}
                  locked={error}
                  change={(next) => {
                    update(next);
                    if (next.rules !== route.rules) setRaw(null);
                  }}
                />
              )}
            </div>
            {error && <p role="alert">{t('api.mock.unsigned')}</p>}
          </>
        )}
      </fieldset>
    </div>
  );
}
