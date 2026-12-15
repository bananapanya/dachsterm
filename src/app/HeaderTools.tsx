import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { ToolbarMenu } from '../components/ToolbarMenu';
import { games, type GameId } from '../features/games/catalog';
import { monitorTools, networkTools, toolActions, type ToolId } from '../features/tools/catalog';
import { UpdateBadge } from '../features/updates/UpdateBadge';
import { InstallLocationPrompt } from '../features/updates/InstallLocationPrompt';
import { tr, useTranslation } from '../lib/i18n';
import { desktop } from '../lib/ipc';
import { shortcutOf, type ActionId } from './actionCatalog';
import { useAppMenu } from './appMenu';
import type { AppShortcut } from './appShortcuts';

function IconButton({
  icon,
  label,
  keys,
  run,
  pressed,
  controls,
}: {
  icon: IconName;
  label: string;
  /** The action whose shortcut the tooltip shows. */
  keys: ActionId;
  run: () => void;
  pressed?: boolean;
  controls?: string;
}) {
  return (
    <button
      className="header-icon"
      aria-label={label}
      title={`${label} · ${shortcutOf(keys)}`}
      aria-expanded={pressed}
      aria-controls={controls}
      onClick={run}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}

/** Left of the title bar: the sidebar toggle and the tools menu. */
export function HeaderMenus({
  sidebarOpen,
  toggleSidebar,
  run,
  activeTool,
  activeGame,
  preview,
}: {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  /** Runs a menu item as the palette does, from `actionCatalog.ts`. */
  run: (id: ActionId) => void;
  activeTool: ToolId | null;
  activeGame: GameId | null;
  /** Opens the terminal preview, which only the browser run without a backend offers. */
  preview: () => void;
}) {
  return (
    <>
      <IconButton
        icon="sidebar"
        label={tr('app.headerTools.sidebar')}
        keys="view.sidebar"
        pressed={sidebarOpen}
        controls="workspace-sidebar"
        run={toggleSidebar}
      />
      <ToolbarMenu label={tr('app.headerTools.tools')}>
        {toolActions.map((tool) => (
          <button key={tool.id} onClick={() => run(`tool.${tool.id}`)}>
            <Icon name={tool.icon} size={14} />
            {tool.title}
          </button>
        ))}
        {monitorTools.map((tool) => (
          <button
            key={tool.id}
            aria-current={activeTool === tool.id ? 'page' : undefined}
            onClick={() => run(`tool.${tool.id}`)}
          >
            <Icon name={tool.icon} size={14} />
            {tool.title}
          </button>
        ))}
        <span className="menu-label">{tr('app.headerTools.network')}</span>
        <nav aria-label={tr('app.headerTools.networkToolsList')}>
          {networkTools.map((tool) => (
            <button
              key={tool.id}
              aria-current={activeTool === tool.id ? 'page' : undefined}
              onClick={() => run(`tool.${tool.id}`)}
            >
              <Icon name={tool.icon} size={14} />
              {tool.title}
            </button>
          ))}
        </nav>
        <span className="menu-label">{tr('app.headerTools.games')}</span>
        <nav className="menu-columns" aria-label={tr('app.headerTools.gameList')}>
          {games.map((game) => (
            <button
              key={game.id}
              aria-current={activeGame === game.id ? 'page' : undefined}
              onClick={() => run(`game.${game.id}`)}
            >
              {game.title}
            </button>
          ))}
        </nav>
        {!desktop && (
          <>
            <span className="menu-label">{tr('app.headerTools.developmentRun')}</span>
            <button onClick={preview}>{tr('app.headerTools.terminalPreview')}</button>
          </>
        )}
      </ToolbarMenu>
    </>
  );
}

/**
 * Right of the title bar: what used to sit in the view and tools menus, one icon each. Like the
 * update notice here, the macOS menu bar's About, update and help items belong to the main window.
 */
export function HeaderActions({
  run,
  chat,
  fail,
}: {
  run: (shortcut: AppShortcut) => void;
  /** The agent chat launcher, which keeps its own popover. */
  chat: ReactNode;
  fail: (message: string) => void;
}) {
  const t = useTranslation();
  useAppMenu(fail);
  return (
    <>
      <UpdateBadge />
      <InstallLocationPrompt />
      {chat}
      <IconButton
        icon="snippet"
        label={tr('app.headerTools.command')}
        keys="tool.commands"
        run={() => run({ name: 'commands' })}
      />
      <IconButton
        icon="tunnel"
        label={tr('app.headerTools.tunnels')}
        keys="tool.tunnels"
        run={() => run({ name: 'tunnels' })}
      />
      <span className="header-divider" aria-hidden="true" />
      <IconButton
        icon="keyboard"
        label={tr('app.headerTools.keyboardShortcuts')}
        keys="app.help"
        run={() => run({ name: 'help' })}
      />
      <IconButton
        icon="settings"
        label={t('settings.title')}
        keys="app.settings"
        run={() => run({ name: 'settings' })}
      />
    </>
  );
}
