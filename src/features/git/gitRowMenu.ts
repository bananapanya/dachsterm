import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import type { GitRow } from './gitViewModel';
import type { GitActionItem } from './gitWriteMenu';

/** What a file's row can open. The tabs and the external editor belong to the app around the view. */
export type RowOpeners = {
  file: (path: string) => void;
  diff: (row: GitRow) => void;
  external: (path: string) => void;
};

/** A name that is not UTF-8 is not the real one, and a deleted file has nothing left to open. */
export const rowExists = (row: GitRow) => row.readable && row.change !== 'deleted';

/** A conflict has no single other side to compare with, so it only opens as a file. */
export function rowOpenItems(row: GitRow, path: string, openers: RowOpeners): MenuItem[] {
  const file: GitActionItem = {
    label: tr('git.gitRowMenu.openFile'),
    icon: 'file',
    disabled: !rowExists(row),
    run: () => openers.file(path),
  };
  if (row.group === 'conflict') return [file];
  return [
    file,
    { label: tr('git.gitRowMenu.openDiff'), disabled: !row.readable, run: () => openers.diff(row) },
  ];
}
