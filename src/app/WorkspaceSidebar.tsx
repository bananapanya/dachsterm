import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { ResizeHandle } from '../components/ResizeHandle';
import { useTranslation } from '../lib/i18n';
import { readSetting, saveSetting } from '../lib/saveSetting';
import { shortcutOf } from './actionCatalog';
import { ConnectionTree } from './ConnectionTree';
import { SidebarTabs, type SidebarView } from './SidebarTabs';
import { isNarrowViewport } from './useNarrowViewport';

const minWidth = 200;
const maxWidth = 420;
const searchId = 'sidebar-connection-search';

export function useWorkspaceSidebar(
  narrow: boolean,
  fullscreen: boolean,
  toggleFullscreen: () => Promise<void>,
) {
  const [dockedOpen, setDockedOpen] = useState(() => readSetting('dachsterm.sidebar') !== 'false');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [width, setWidth] = useState(() =>
    Math.max(minWidth, Math.min(maxWidth, Number(readSetting('dachsterm.leftWidth')) || 240)),
  );
  const [view, choose] = useState<SidebarView>('connections');
  useEffect(() => saveSetting('dachsterm.sidebar', String(dockedOpen)), [dockedOpen]);
  useEffect(() => saveSetting('dachsterm.leftWidth', String(width)), [width]);
  // Leaving drawer layout dismisses it, even when the docked sidebar stays open.
  if (!narrow && drawerOpen) setDrawerOpen(false);

  async function show(view: SidebarView, focusSearch = false) {
    if (fullscreen) await toggleFullscreen();
    choose(view);
    if (isNarrowViewport()) setDrawerOpen(true);
    else setDockedOpen(true);
    const focusId = focusSearch ? searchId : `sidebar-tab-${view}`;
    requestAnimationFrame(() => document.getElementById(focusId)?.focus());
  }
  function toggle() {
    if (fullscreen) void show(view);
    else if (narrow) setDrawerOpen((open) => !open);
    else setDockedOpen((open) => !open);
  }
  function revealFiles() {
    choose('files');
    // A connection can finish after a resize. Keep a narrow window's terminal uncovered.
    if (!isNarrowViewport()) setDockedOpen(true);
  }
  return {
    open: narrow ? drawerOpen : dockedOpen,
    drawerOpen,
    closeDrawer: () => setDrawerOpen(false),
    width,
    setWidth,
    view,
    choose,
    toggle,
    show,
    revealFiles,
  };
}

export function WorkspaceSidebar({
  sidebar,
  connections,
  enterApi,
  children,
}: {
  sidebar: ReturnType<typeof useWorkspaceSidebar>;
  connections: Omit<ComponentProps<typeof ConnectionTree>, 'query'>;
  enterApi: (keepSidebar: boolean) => void;
  children: ReactNode;
}) {
  const t = useTranslation();
  const [query, setQuery] = useState('');
  return (
    <>
      {sidebar.drawerOpen && (
        <button
          className="sidebar-backdrop"
          aria-label={t('app.app.closeSidebar')}
          onClick={sidebar.closeDrawer}
        />
      )}
      <div
        id="workspace-sidebar"
        className="workspace-sidebar"
        hidden={!sidebar.open}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && sidebar.drawerOpen && !document.querySelector('dialog[open]')) {
            e.stopPropagation();
            sidebar.closeDrawer();
            document.querySelector<HTMLElement>('[aria-controls="workspace-sidebar"]')?.focus();
          }
        }}
      >
        <SidebarTabs view={sidebar.view} choose={sidebar.choose} enterApi={enterApi} />
        <aside
          id="session-sidebar"
          className="sessions connections-view"
          aria-label={t('tree.browse')}
          hidden={sidebar.view !== 'connections'}
        >
          <div className="sidebar-search">
            <input
              id={searchId}
              type="search"
              aria-label={t('tree.search')}
              placeholder={t('tree.searchHint', { shortcut: shortcutOf('connection.search') })}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="connections-scroll">
            <ConnectionTree {...connections} query={query} />
          </div>
        </aside>
        {children}
      </div>
      {sidebar.open && !sidebar.drawerOpen && (
        <ResizeHandle
          value={sidebar.width}
          min={minWidth}
          max={maxWidth}
          onChange={sidebar.setWidth}
          label={t('app.app.sidebarWidth')}
        />
      )}
    </>
  );
}
