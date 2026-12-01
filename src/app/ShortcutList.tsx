import { onLocaleChange, tr } from '../lib/i18n';
import { isMac, modKey } from '../lib/platform';

function buildRows(): [string, string][] {
  return [
    [tr('app.shortcutList.newConnection'), modKey('Shift+N')],
    [tr('app.shortcutList.localTerminal'), modKey('Shift+L')],
    [tr('app.shortcutList.commandSnippetsDefaultCommands'), modKey('Shift+S')],
    [tr('app.shortcutList.tunnels'), modKey('Shift+U')],
    [tr('settings.title'), modKey(',')],
    [tr('app.shortcutList.keyboardShortcuts'), modKey('Shift+/')],
    [tr('app.shortcutList.collapseExpandSidebar'), modKey('Shift+B')],
    [tr('app.shortcutList.searchConnections'), modKey('Shift+O')],
    [tr('tree.files'), modKey('Shift+E')],
    [tr('app.shortcutList.searchTerminal'), modKey('Shift+F')],
    [tr('app.shortcutList.saveFileSaveAsAnother'), `${modKey('S')} / ${modKey('Shift+S')}`],
    [tr('app.shortcutList.fullScreenExit'), 'F11'],
    [tr('app.shortcutList.expandSelectedTerminalRestoreSplit'), modKey('Shift+Enter')],
    [
      tr('app.shortcutList.moveFocusBetweenTabs'),
      tr('app.shortcutList.arrowKey', { value1: modKey('Alt') }),
    ],
    [tr('app.shortcutList.splitToTheRightOn'), modKey('Shift+\\')],
    [tr('app.shortcutList.serverManagementSshTab'), modKey('Shift+J')],
    [tr('app.shortcutList.reviewChangesSshTab'), modKey('Shift+G')],
    [tr('app.shortcutList.pauseInputSelectInputWindow'), modKey('Shift+M')],
    [tr('app.shortcutList.moveToNextInputWait'), modKey('Shift+.')],
    [tr('app.shortcutList.agentChatNewChatLocation'), modKey('Shift+A')],
    [tr('app.shortcutList.tabNavigationTabFocus'), '← / → · Home / End'],
    [tr('app.shortcutList.tabMenuArrangeAllTabs'), tr('app.shortcutList.shiftF10MenuKeyRight')],
    [tr('app.shortcutList.rowMenuInNetworkTools'), tr('app.shortcutList.shiftF10MenuKeyRight')],
    [tr('app.shortcutList.terminalCopyPaste'), `${modKey('Shift+C')} / V · Shift+Insert`],
    [
      tr('app.shortcutList.terminalFontSize'),
      tr('app.shortcutList.scroll', { value1: isMac ? '⌘' : 'Ctrl' }),
    ],
    [tr('app.shortcutList.moveToPreviousNextPrompt'), `${modKey('Shift+↑')} / ↓`],
    [tr('app.shortcutList.selectPasteInTuiMouse'), tr('app.shortcutList.shiftDragRightClick')],
    [tr('app.shortcutList.closeMenuDialog'), 'Esc'],
    ...(isMac ? [[tr('app.shortcutList.closeTabCloseWindowIf'), '⌘W'] as [string, string]] : []),
  ];
}
let rows = buildRows();
onLocaleChange(() => {
  rows = buildRows();
});

export function ShortcutList() {
  return (
    <dl className="shortcut-list">
      {rows.map(([name, keys]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <kbd>{keys}</kbd>
          </dd>
        </div>
      ))}
    </dl>
  );
}
