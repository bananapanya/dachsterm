import { tr } from '../lib/i18n';
import { useTranslation } from '../lib/i18n';
import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { LazySshKeyDialog } from '../components/NewSshKey';
import { ToolbarMenu } from '../components/ToolbarMenu';
import { games, type GameId } from '../features/games/catalog';
import { networkTools, toolActions, type ToolId } from '../features/tools/catalog';
import { UpdateBadge } from '../features/updates/UpdateBadge';
import { desktop } from '../lib/ipc';
import { modKey } from '../lib/platform';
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
  /** The shortcut after Ctrl or Command, shown in the tooltip. */
  keys: string;
  run: () => void;
  pressed?: boolean;
  controls?: string;
}) {
  return (
    <button
      className="header-icon"
      aria-label={label}
      title={`${label} · ${modKey(keys)}`}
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
  tools,
  activeTool,
  activeGame,
  openGame,
  preview,
}: {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  tools: { tunnels: () => void; editor: () => void; network: (id: ToolId) => void };
  activeTool: ToolId | null;
  activeGame: GameId | null;
  openGame: (id: GameId) => void;
  /** Opens the terminal preview, which only the browser run without a backend offers. */
  preview: () => void;
}) {
  const [makingKey, setMakingKey] = useState(false);
  const run = {
    tunnels: tools.tunnels,
    sshKey: () => setMakingKey(true),
    editor: tools.editor,
  };
  return (
    <>
      <IconButton
        icon="sidebar"
        label={tr('app.headerTools.sidebar')}
        keys="Shift+B"
        pressed={sidebarOpen}
        controls="workspace-sidebar"
        run={toggleSidebar}
      />
      <ToolbarMenu label={tr('app.headerTools.tools')}>
        {toolActions.map((tool) => (
          <button key={tool.id} onClick={run[tool.id]}>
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
              onClick={() => tools.network(tool.id)}
            >
              <Icon name="activity" size={14} />
              {tool.title}
            </button>
          ))}
        </nav>
        <span className="menu-label">{tr('app.headerTools.games')}</span>
        <nav aria-label={tr('app.headerTools.gameList')}>
          {games.map((game) => (
            <button
              key={game.id}
              aria-current={activeGame === game.id ? 'page' : undefined}
              onClick={() => openGame(game.id)}
            >
              <Icon name="game" size={14} />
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
      {makingKey && <LazySshKeyDialog close={() => setMakingKey(false)} />}
    </>
  );
}

/** Right of the title bar: what used to sit in the view and tools menus, one icon each. */
export function HeaderActions({
  run,
  chat,
}: {
  run: (shortcut: AppShortcut) => void;
  /** The agent chat launcher, which keeps its own popover. */
  chat: ReactNode;
}) {
  const t = useTranslation();
  return (
    <>
      <UpdateBadge />
      {chat}
      <IconButton
        icon="snippet"
        label={tr('app.headerTools.command')}
        keys="Shift+S"
        run={() => run({ name: 'commands' })}
      />
      <IconButton
        icon="tunnel"
        label={tr('app.headerTools.tunnels')}
        keys="Shift+U"
        run={() => run({ name: 'tunnels' })}
      />
      <span className="header-divider" aria-hidden="true" />
      <IconButton
        icon="keyboard"
        label={tr('app.headerTools.keyboardShortcuts')}
        keys="Shift+/"
        run={() => run({ name: 'help' })}
      />
      <IconButton
        icon="settings"
        label={t('settings.title')}
        keys=","
        run={() => run({ name: 'settings' })}
      />
    </>
  );
}
