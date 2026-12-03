import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import { isMac, modKey } from '../../lib/platform';

/** Menu items both file panels share. */
export const copyPathsItem = (paths: string[], fail: (message: string) => void): MenuItem => ({
  label: tr('sftp.fileMenuItems.copyFullPath'),
  run: () =>
    void navigator.clipboard
      .writeText(paths.join('\n'))
      .catch(() => fail(tr('sftp.fileMenuItems.failedToCopyPath'))),
});

export const fileKeys = {
  copy: modKey('C'),
  cut: modKey('X'),
  paste: modKey('V'),
  delete: isMac ? '⌘⌫' : 'Delete',
};

/** Delete, and on a Mac also Finder's Command+Backspace. */
export const isDeleteKey = (event: Pick<KeyboardEvent, 'key' | 'metaKey'>) =>
  event.key === 'Delete' || (isMac && event.metaKey && event.key === 'Backspace');
