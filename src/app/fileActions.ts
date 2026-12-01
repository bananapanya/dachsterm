import { sessionSource } from '../features/terminal/sessionKind';
import { requestAddressEdit } from '../lib/addressRequest';
import type { ActionEntry } from './actionCatalog';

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
