import type { ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { Icon } from '../../../components/Icon';
import { anchorBelow, type MenuPoint } from '../../../components/ContextMenu';

export type ApiSidebarView = 'collections' | 'mocks' | 'history';
export function SidebarPanel({
  prefix,
  name,
  active,
  children,
}: {
  prefix: string;
  name: ApiSidebarView;
  active: ApiSidebarView;
  children: ReactNode;
}) {
  const id = prefix + '-' + name;
  return (
    <div
      role="tabpanel"
      id={id + '-panel'}
      aria-labelledby={id}
      className="api-sidebar-panel"
      hidden={active !== name}
    >
      {children}
    </div>
  );
}
export function CollectionToolbar({
  add,
  refresh,
  query,
  search,
}: {
  add(at: MenuPoint): void;
  refresh(): void;
  query: string;
  search(query: string): void;
}) {
  const t = useTranslation();
  return (
    <div className="api-toolbar">
      <label className="api-search">
        <Icon name="search" size={14} />
        <input
          type="search"
          aria-label={t('api.search')}
          placeholder={t('api.search')}
          value={query}
          onChange={(event) => search(event.target.value)}
        />
      </label>
      <button
        type="button"
        aria-haspopup="menu"
        title={t('api.addCollection')}
        aria-label={t('api.addCollection')}
        onClick={(event) => add(anchorBelow(event.currentTarget))}
      >
        <Icon name="folderPlus" size={16} />
      </button>
      <button
        type="button"
        title={t('common.refresh')}
        aria-label={t('common.refresh')}
        onClick={refresh}
      >
        <Icon name="refresh" size={15} />
      </button>
    </div>
  );
}
export function SidebarActions({
  newRequest,
  measure,
  view,
  choose,
  prefix,
}: {
  newRequest(): void;
  measure(): void;
  view: ApiSidebarView;
  choose(view: ApiSidebarView): void;
  prefix: string;
}) {
  const t = useTranslation();
  const views = ['collections', 'history', 'mocks'] as const;
  return (
    <>
      <div className="api-sidebar-actions">
        <button
          type="button"
          className="primary"
          title={t('api.newDraft')}
          aria-label={t('api.newDraft')}
          onClick={newRequest}
        >
          <Icon name="plus" size={14} />
          {t('api.newRequest')}
        </button>
        <button
          type="button"
          className="api-performance-action"
          title={t('api.load.serverMeasurement')}
          aria-label={t('api.sidebarPerformance')}
          onClick={measure}
        >
          <span aria-hidden="true">
            <Icon name="activity" size={14} />
          </span>
          <span>{t('api.sidebarPerformance')}</span>
        </button>
      </div>
      <div role="tablist" aria-label={t('api.sidebarViews')} className="api-sidebar-views">
        {views.map((id) => (
          <button
            key={id}
            id={prefix + '-' + id}
            role="tab"
            type="button"
            tabIndex={view === id ? 0 : -1}
            aria-selected={view === id}
            aria-controls={prefix + '-' + id + '-panel'}
            onClick={() => choose(id)}
            onKeyDown={(event) => {
              let next: ApiSidebarView;
              if (event.key === 'Home') next = 'collections';
              else if (event.key === 'End') next = 'mocks';
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                next =
                  views[
                    (views.indexOf(id) + (event.key === 'ArrowRight' ? 1 : views.length - 1)) %
                      views.length
                  ];
              else return;
              event.preventDefault();
              event.stopPropagation();
              choose(next);
              document.getElementById(prefix + '-' + next)?.focus();
            }}
          >
            <Icon
              name={id === 'history' ? 'clock' : id === 'mocks' ? 'server' : 'folder'}
              size={14}
            />
            {t(
              id === 'history'
                ? 'api.history'
                : id === 'mocks'
                  ? 'api.mock.services'
                  : 'api.collections',
            )}
          </button>
        ))}
      </div>
    </>
  );
}
