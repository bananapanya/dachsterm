import { tr, type MessageKey } from '../lib/i18n';
import { titled } from './actionEntry';
import { allTabs, type Preset, type Side } from './workspaceLayout';

export const tooNarrow = () => tr('app.actionCatalog.windowTooNarrow');
const notSplit = () => tr('app.actionCatalog.noSplitPanes');

/** Ctrl/Cmd+Alt with an arrow moves between panes; Ctrl+Alt+Shift stays with the terminal. */
const focusEntry = <N extends string>(name: N, side: Side, title: MessageKey, code: string) =>
  titled(title, {
    id: `view.focus${name}` as const,
    group: 'view',
    shortcut: { name: 'moveFocus', side },
    keys: { code, alt: true },
    blocked: (c) => (c.workspace.groupCount > 1 ? null : notSplit()),
    run: (c) => c.workspace.moveFocus(side),
  });

/** Every tab in the window at once. */
const arrangeEntry = (preset: Preset, title: MessageKey) =>
  titled(title, {
    id: `layout.${preset}` as const,
    group: 'view',
    blocked: (c) =>
      c.narrow
        ? tooNarrow()
        : preset === 'single' && c.workspace.groupCount < 2
          ? notSplit()
          : allTabs(c.workspace.layout.root).length < 2 && c.workspace.groupCount < 2
            ? tr('app.actionCatalog.needTwoTabs')
            : null,
    run: (c) => {
      c.workspace.preset(preset);
      c.arranged();
    },
  });

/** What the window shows and how it is divided. */
export const viewEntries = [
  titled('app.actionCatalog.commandPalette', {
    id: 'app.palette',
    group: 'view',
    shortcut: { name: 'palette' },
    // P as in editors. xterm.js sends nothing for Ctrl+Shift+P, and the editor tabs use F1.
    keys: { code: 'KeyP', shift: true },
    run: (c) => c.open.palette(),
  }),
  titled('app.shortcutList.collapseExpandSidebar', {
    id: 'view.sidebar',
    group: 'view',
    shortcut: { name: 'sidebar' },
    keys: { code: 'KeyB', shift: true },
    run: (c) => c.sidebar.toggle(),
  }),
  titled('app.actionCatalog.showFiles', {
    id: 'view.files',
    group: 'view',
    shortcut: { name: 'files' },
    keys: { code: 'KeyE', shift: true },
    run: (c) => c.sidebar.show('files'),
  }),
  titled('app.actionCatalog.showGit', {
    id: 'view.git',
    group: 'view',
    run: (c) => c.sidebar.show('git'),
  }),
  titled('app.actionCatalog.showApi', {
    id: 'view.api',
    group: 'view',
    run: (c) => c.sidebar.show('api'),
  }),
  titled('app.actionCatalog.viewActivity', {
    id: 'view.activity',
    group: 'view',
    run: (c) => c.open.activity(),
  }),
  titled('app.shortcutList.fullScreenExit', {
    id: 'view.fullscreen',
    group: 'view',
    shortcut: { name: 'fullscreen' },
    keys: { code: 'F11', plain: true },
    run: (c) => c.fullscreen.toggle(),
  }),
  titled('app.shortcutList.expandSelectedTerminalRestoreSplit', {
    id: 'view.zoom',
    group: 'view',
    shortcut: { name: 'zoom' },
    keys: { code: 'Enter', shift: true },
    blocked: (c) => (c.workspace.groupCount > 1 ? null : notSplit()),
    run: (c) => c.workspace.toggleZoom(),
  }),
  arrangeEntry('columns', 'app.tabMenu.splitAllTabsHorizontally'),
  arrangeEntry('rows', 'app.tabMenu.splitAllTabsVertically'),
  arrangeEntry('grid', 'app.tabMenu.splitAllTabs2x2'),
  arrangeEntry('single', 'app.tabMenu.mergeAllTabs'),
  focusEntry('Left', 'left', 'app.actionCatalog.focusLeft', 'ArrowLeft'),
  focusEntry('Right', 'right', 'app.actionCatalog.focusRight', 'ArrowRight'),
  focusEntry('Up', 'top', 'app.actionCatalog.focusUp', 'ArrowUp'),
  focusEntry('Down', 'bottom', 'app.actionCatalog.focusDown', 'ArrowDown'),
] as const;
