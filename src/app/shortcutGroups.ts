import { tr, type MessageKey } from '../lib/i18n';
import { isMac, modKey } from '../lib/platform';
import { shortcutOf, titleOf, type ActionId } from './actionCatalog';
import { paletteGroupLabel } from './paletteSearch';

/** One line of the shortcut list: an action, or a key the focused content handles itself. */
export type ShortcutLine = { title: string; keys: string; actions: readonly ActionId[] };
export type ShortcutGroup = { title: string; rows: readonly ShortcutLine[] };

const focusIds = ['view.focusLeft', 'view.focusRight', 'view.focusUp', 'view.focusDown'] as const;
const owned = (title: MessageKey, keys: string): ShortcutLine => ({
  title: tr(title),
  keys,
  actions: [],
});
const menuKeys = () => tr('app.shortcutList.shiftF10MenuKeyRight');
const line = (id: ActionId): ShortcutLine => ({
  title: titleOf(id),
  keys: shortcutOf(id),
  actions: [id],
});
const lines = (...ids: ActionId[]) => ids.map(line);

/** The keyboard shortcut list under the palette's own headings, in the order it is read. */
export function shortcutGroups(): ShortcutGroup[] {
  return [
    {
      title: tr('app.shortcutList.start'),
      rows: lines(
        'app.palette',
        'connection.new',
        'terminal.local',
        'connection.search',
        'chat.open',
        'api.new',
      ),
    },
    {
      title: paletteGroupLabel('terminal'),
      rows: [
        ...lines('terminal.search', 'tab.splitRight', 'terminal.inputScope', 'chat.nextAgent'),
        owned('app.shortcutList.terminalCopyPaste', `${modKey('Shift+C')} / V · Shift+Insert`),
        owned(
          'app.shortcutList.terminalFontSize',
          tr('app.shortcutList.scroll', { value1: isMac ? '⌘' : 'Ctrl' }),
        ),
        owned('app.shortcutList.moveToPreviousNextPrompt', `${modKey('Shift+↑')} / ↓`),
        owned('app.shortcutList.selectPasteInTuiMouse', tr('app.shortcutList.shiftDragRightClick')),
      ],
    },
    {
      title: paletteGroupLabel('view'),
      rows: [
        ...lines('view.sidebar', 'view.files', 'view.fullscreen', 'view.zoom'),
        {
          title: tr('app.shortcutList.moveFocusBetweenTabs'),
          keys: tr('app.shortcutList.arrowKey', { value1: modKey('Alt') }),
          actions: focusIds,
        },
        owned('app.shortcutList.tabNavigationTabFocus', '← / → · Home / End'),
        owned('app.shortcutList.tabMenuArrangeAllTabs', menuKeys()),
        owned('app.shortcutList.closeMenuDialog', 'Esc'),
        ...(isMac ? [owned('app.shortcutList.closeTabCloseWindowIf', '⌘W')] : []),
      ],
    },
    {
      title: paletteGroupLabel('tools'),
      rows: [
        ...lines('tool.commands', 'tool.tunnels', 'tab.server', 'tab.review'),
        owned('app.shortcutList.saveFileSaveAsAnother', `${modKey('S')} / ${modKey('Shift+S')}`),
        owned('app.shortcutList.rowMenuInNetworkTools', menuKeys()),
      ],
    },
    { title: paletteGroupLabel('settings'), rows: lines('app.settings', 'app.help') },
  ];
}
