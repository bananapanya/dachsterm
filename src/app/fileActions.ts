import { sessionSource } from '../features/terminal/sessionKind';
import { requestAddressEdit } from '../lib/addressRequest';
import type { ActionContext, ActionEntry } from './actionCatalog';
import { insertBlocked, openHereBlocked, type FolderTab } from './folderActions';

/** The palette's way into the address bar of the selected tab's files (FX.1). */
export const goToPathEntry = {
  id: 'files.goToPath',
  title: '경로로 이동…',
  group: '보기',
  blocked: (c) =>
    c.selected && sessionSource(c.selected) ? null : '파일을 볼 수 있는 탭을 선택하세요.',
  run: (c) => {
    const source = c.selected && sessionSource(c.selected);
    if (!source) return;
    // An FTP tab shows its files itself; the others show them in the sidebar.
    if (source.kind !== 'ftp') c.sidebar.show('files');
    requestAddressEdit(source);
  },
} as const satisfies ActionEntry;

/** The folder the selected tab's file view is on, or why the action has none to work with. */
const folderBlocked = (c: ActionContext, tabBlocked: (tab: FolderTab) => string | null) =>
  !c.selected
    ? '터미널 탭을 선택하세요.'
    : (tabBlocked(c.selected) ??
      (c.selected.fileLocation() ? null : '파일 보기에서 폴더를 연 뒤 다시 실행하세요.'));

/** The folder menu's two terminal items for the folder on screen (FX.2). */
export const folderEntries = [
  {
    id: 'files.terminalHere',
    title: '현재 폴더에서 터미널 열기',
    group: '탭',
    blocked: (c) => folderBlocked(c, openHereBlocked),
    run: (c) => {
      const folder = c.selected?.fileLocation();
      if (c.selected && folder) c.folders.openHere(c.selected, folder);
    },
  },
  {
    id: 'files.insertFolderPath',
    title: '현재 폴더 경로를 터미널에 넣기',
    group: '탭',
    blocked: (c) => folderBlocked(c, insertBlocked),
    run: (c) => {
      const folder = c.selected?.fileLocation();
      if (c.selected && folder) c.folders.insertPath(c.selected, folder);
    },
  },
] as const satisfies readonly ActionEntry[];

/** The palette's way to search under the folder of the selected tab's file view (FX.4, FX.5). */
const searchEntry = <Id extends string>(id: Id, title: string, mode: 'name' | 'content') =>
  ({
    id,
    title,
    group: '도구',
    blocked: (c) => {
      const source = c.selected && sessionSource(c.selected);
      if (!c.selected) return '터미널 탭을 선택하세요.';
      // An FTP server cannot run a search, and other tabs have no files.
      if (!source || source.kind === 'ftp') return '이 탭의 파일에서는 찾을 수 없습니다.';
      return c.selected.fileLocation() ? null : '파일 보기에서 폴더를 연 뒤 다시 실행하세요.';
    },
    run: (c) => {
      const source = c.selected && sessionSource(c.selected);
      const root = c.selected?.fileLocation();
      if (source && source.kind !== 'ftp' && root)
        c.search({ kind: 'fileSearch', source, root, mode });
    },
  }) satisfies ActionEntry;

export const searchEntries = [
  searchEntry('files.searchNames', '파일 이름으로 찾기…', 'name'),
  searchEntry('files.searchContent', '파일 내용 찾기…', 'content'),
] as const;
