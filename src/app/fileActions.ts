import { sessionSource } from '../features/terminal/sessionKind';
import { requestAddressEdit } from '../lib/addressRequest';
import { tr, type MessageKey } from '../lib/i18n';
import { titled, type ActionContext } from './actionEntry';
import { insertBlocked, openHereBlocked, type FolderTab } from './folderActions';
import type { PaletteItem } from './paletteSearch';

/** The palette's way into the address bar of the selected tab's files (FX.1). */
export const goToPathEntry = titled('app.fileActions.goToPath', {
  id: 'files.goToPath',
  group: 'files',
  blocked: (c) =>
    c.selected && sessionSource(c.selected) ? null : tr('app.fileActions.selectTabWithFiles'),
  run: (c) => {
    const source = c.selected && sessionSource(c.selected);
    if (!source) return;
    // An FTP tab shows its files itself; the others show them in the sidebar.
    if (source.kind !== 'ftp') c.sidebar.show('files');
    requestAddressEdit(source);
  },
});

const selectTerminal = () => tr('app.actionCatalog.selectTerminalTab');
const openFolderFirst = () => tr('app.fileActions.openFolderFirst');

/** The folder the selected tab's file view is on, or why the action has none to work with. */
const folderBlocked = (c: ActionContext, tabBlocked: (tab: FolderTab) => string | null) =>
  !c.selected
    ? selectTerminal()
    : (tabBlocked(c.selected) ?? (c.selected.fileLocation() ? null : openFolderFirst()));

/** The folder menu's two terminal items for the folder on screen (FX.2). */
export const folderEntries = [
  titled('app.fileActions.openTerminalInFolder', {
    id: 'files.terminalHere',
    group: 'files',
    blocked: (c) => folderBlocked(c, openHereBlocked),
    run: (c) => {
      const folder = c.selected?.fileLocation();
      if (c.selected && folder) c.folders.openHere(c.selected, folder);
    },
  }),
  titled('app.fileActions.insertFolderPath', {
    id: 'files.insertFolderPath',
    group: 'files',
    blocked: (c) => folderBlocked(c, insertBlocked),
    run: (c) => {
      const folder = c.selected?.fileLocation();
      if (c.selected && folder) c.folders.insertPath(c.selected, folder);
    },
  }),
] as const;

/** Why the selected tab's files cannot be searched now, or null. */
function searchBlocked(c: ActionContext) {
  const source = c.selected && sessionSource(c.selected);
  if (!c.selected) return selectTerminal();
  // An FTP server cannot run a search, and other tabs have no files.
  if (!source || source.kind === 'ftp') return tr('app.fileActions.cannotSearchHere');
  return c.selected.fileLocation() ? null : openFolderFirst();
}
function runSearch(c: ActionContext, mode: 'name' | 'content', query?: string) {
  const source = c.selected && sessionSource(c.selected);
  const root = c.selected?.fileLocation();
  if (source && source.kind !== 'ftp' && root)
    c.search({ kind: 'fileSearch', source, root, mode, query });
}

/** The palette's way to search under the folder of the selected tab's file view (FX.4, FX.5). */
const searchEntry = <Id extends string>(id: Id, title: MessageKey, mode: 'name' | 'content') =>
  titled(title, {
    id,
    group: 'files',
    blocked: searchBlocked,
    run: (c) => runSearch(c, mode),
  });

export const searchEntries = [
  searchEntry('files.searchNames', 'app.fileActions.searchNames', 'name'),
  searchEntry('files.searchContent', 'app.fileActions.searchContent', 'content'),
] as const;

/** The same search with the words typed in the palette, which picking it starts. */
export function findFilesItem(c: ActionContext, mode: 'name' | 'content', text: string) {
  const entry = searchEntries[mode === 'name' ? 0 : 1];
  return {
    // The action's own id, so a pick lists that action as recent rather than the words.
    id: `action:${entry.id}`,
    title: !text
      ? entry.title
      : tr(mode === 'name' ? 'app.fileActions.findNamed' : 'app.fileActions.findContaining', {
          text,
        }),
    group: 'files',
    detail: c.selected?.fileLocation() ?? undefined,
    blocked: searchBlocked(c),
    run: () => runSearch(c, mode, text || undefined),
  } satisfies PaletteItem;
}
