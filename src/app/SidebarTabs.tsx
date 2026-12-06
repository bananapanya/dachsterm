import { useTranslation } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { shortcutOf, type ActionId } from './actionCatalog';
import './sidebarTabs.css';

export type SidebarView = 'connections' | 'files' | 'git' | 'api';
const views: [
  SidebarView,
  'tree.connections' | 'tree.files' | 'Git' | 'API',
  'server' | 'folder' | 'branch' | 'snippet',
  string,
  ActionId?,
][] = [
  ['connections', 'tree.connections', 'server', 'session-sidebar', 'view.sidebar'],
  ['files', 'tree.files', 'folder', 'file-sidebar', 'view.files'],
  ['git', 'Git', 'branch', 'git-sidebar'],
  ['api', 'API', 'snippet', 'api-sidebar'],
];

/**
 * The top line of the sidebar switches views. Adding is in the
 * connection tree's section menus, and the sidebar folds from the title bar or Ctrl/Cmd+Shift+B.
 */
export function SidebarTabs({
  view,
  choose,
  enterApi,
}: {
  view: SidebarView;
  choose: (view: SidebarView) => void;
  enterApi: (keepSidebar: boolean) => void;
}) {
  const t = useTranslation();
  return (
    <div className="sidebar-head">
      <div
        className="sidebar-tabs"
        role="tablist"
        aria-label={t('tree.views')}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const at = views.findIndex(([id]) => id === view);
          const step = e.key === 'ArrowRight' ? 1 : -1;
          const index =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? views.length - 1
                : (at + step + views.length) % views.length;
          const next = views[index][0];
          choose(next);
          if (next === 'api') enterApi(true);
          document.getElementById(`sidebar-tab-${next}`)?.focus();
        }}
      >
        {views.map(([id, key, icon, panel, keys]) => {
          const label = key === 'Git' || key === 'API' ? key : t(key);
          return (
            <button
              key={id}
              id={`sidebar-tab-${id}`}
              role="tab"
              title={keys ? `${label} · ${shortcutOf(keys)}` : label}
              aria-selected={view === id}
              aria-controls={panel}
              tabIndex={view === id ? 0 : -1}
              onClick={() => {
                choose(id);
                if (id === 'api') enterApi(false);
              }}
            >
              <Icon name={icon} size={14} />
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
