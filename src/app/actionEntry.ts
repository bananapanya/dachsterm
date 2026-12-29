import type { GameId } from '../features/games/catalog';
import type { TerminalSession } from '../features/terminal/session';
import type { TabToolId } from '../features/tools/catalog';
import type { HandoffOf } from '../lib/handoff';
import { languages, tr, type MessageKey } from '../lib/i18n';
import type { AppShortcut } from './appShortcuts';
import type { FolderTerminal } from './folderActions';
import type { SidebarView } from './SidebarTabs';
import type { Beside, Workspace } from './useWorkspaceLayout';

/** The palette heading an action is listed under. `paletteGroupLabel` gives its words. */
export type ActionGroup =
  'connection' | 'terminal' | 'files' | 'view' | 'tools' | 'api' | 'chat' | 'settings' | 'game';

/**
 * A physical key with Ctrl, or Command on a Mac, so typing in a shell never hits one. `plain` keys
 * take no modifier and match whatever modifiers are held, as F11 always has.
 */
export type KeyBinding = { code: string; shift?: boolean; alt?: boolean; plain?: boolean };

/** What an action can reach: the handles `App` holds, narrowed to what the actions use. */
export type ActionContext = {
  narrow: boolean;
  /** The focused terminal tab. */
  selected: TerminalSession | undefined;
  workspace: Pick<
    Workspace,
    'moveFocus' | 'toggleZoom' | 'groupCount' | 'focusedGroup' | 'layout' | 'preset' | 'open'
  >;
  fullscreen: { toggle(): void };
  sidebar: { toggle(): void; show(view: SidebarView, focusSearch?: boolean): void };
  reviews: { open(session: TerminalSession): void };
  /** Opens the server management tab of a connected SSH terminal (SM.1). */
  servers: { open(session: TerminalSession): void };
  chats: { toggleLauncher(): void; choose(): void };
  input: { shortcut(): void };
  agents: { next(): void };
  api: {
    newRequest(): void;
    sidebar(action: 'find' | 'import'): void;
    requestFocused: boolean;
    mockFocused: boolean;
    toggleMock(): void;
    environment(): void;
  };
  split(session: TerminalSession, beside: Beside): void;
  folders: FolderTerminal;
  /** After the arrange items, which leave focus where the menu or the palette was. */
  arranged(): void;
  tool(id: TabToolId): void;
  /** Opens the search tab on a folder (FX.4). */
  search(place: HandoffOf<'fileSearch'>): void;
  game(id: GameId): void;
  open: Record<
    | 'local'
    | 'newConnection'
    | 'settings'
    | 'commands'
    | 'tunnels'
    | 'help'
    | 'palette'
    | 'sshKey'
    | 'editor'
    | 'activity',
    () => void
  >;
};

export type ActionEntry = {
  id: string;
  /** The same words in the shortcut list and the command palette, in the display language. */
  title: string;
  /** The title in every language, so a search finds it whichever keyboard is on. */
  words?: string;
  group: ActionGroup;
  /** The shortcut this entry answers, for the code that names one (`keepsShortcut`, buttons). */
  shortcut?: AppShortcut;
  keys?: KeyBinding;
  /** Why the action does nothing right now, or null when it can run. */
  blocked?(context: ActionContext): string | null;
  run(context: ActionContext): void;
};

/**
 * Declares an action whose title is read in the display language each time, so the module-level
 * catalog follows a language switch. `title` is a message key, or the getter of another catalog.
 */
export const titled = <const E extends Omit<ActionEntry, 'title'>>(
  title: MessageKey | (() => string),
  entry: E,
) =>
  Object.defineProperties(entry, {
    title: { get: typeof title === 'function' ? title : () => tr(title), enumerable: true },
    words: {
      value:
        typeof title === 'function'
          ? undefined
          : Object.values(languages)
              .map(({ t }) => t(title))
              .join(' '),
    },
  }) as E & { readonly title: string };
