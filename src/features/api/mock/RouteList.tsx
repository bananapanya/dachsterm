import { Icon } from '../../../components/Icon';
import { type ReactNode, useRef } from 'react';
import { useTranslation } from '../../../lib/i18n';
import type { Route } from './model';

export function RouteList({
  routes,
  selected,
  locked,
  lockSelection,
  choose,
  move,
  children,
}: {
  routes: Route[];
  selected: number;
  locked: boolean;
  lockSelection: boolean;
  choose: (index: number) => void;
  move: (from: number, to: number) => void;
  children: ReactNode;
}) {
  const t = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  return (
    <div className="api-mock-routes" ref={list} role="group" aria-label={t('api.mock.routes')}>
      <strong>{t('api.mock.routes')}</strong>
      <ul>
        {routes.map((route, index) => (
          <li key={index} data-route-index={index}>
            {routes.length > 1 && (
              <span
                className="api-mock-drag"
                aria-hidden="true"
                onPointerDown={(e) => {
                  if (!locked && e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerUp={(e) => {
                  if (locked || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const row = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.closest<HTMLElement>('[data-route-index]');
                  if (row && list.current?.contains(row))
                    move(index, Number(row.dataset.routeIndex));
                }}
              >
                ⠿
              </span>
            )}
            <button
              type="button"
              aria-pressed={selected === index}
              disabled={lockSelection}
              onClick={() => choose(index)}
            >
              <span className="api-method" data-method={route.method}>
                {route.method}
              </span>
              <span className="api-mock-route-path">{route.path}</span> {route.soapOperation}
              {route.soapVersion && ' · SOAP ' + route.soapVersion}
            </button>
          </li>
        ))}
      </ul>
      <div className="form-actions">
        {children}
        {routes.length > 1 && (
          <>
            <button
              type="button"
              title={t('api.mock.moveRouteUp')}
              aria-label={t('api.mock.moveRouteUp')}
              disabled={locked || selected <= 0}
              onClick={() => move(selected, selected - 1)}
            >
              <span className="route-up">
                <Icon name="chevron" size={13} />
              </span>
            </button>
            <button
              type="button"
              title={t('api.mock.moveRouteDown')}
              aria-label={t('api.mock.moveRouteDown')}
              disabled={locked || selected >= routes.length - 1}
              onClick={() => move(selected, selected + 1)}
            >
              <span className="route-down">
                <Icon name="chevron" size={13} />
              </span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
