import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import { modKey } from '../../lib/platform';

/** Menu items both file panels share. */
export const copyPathsItem = (paths: string[], fail: (message: string) => void): MenuItem => ({
  label: tr('sftp.fileMenuItems.copyFullPath'),
  run: () =>
    void navigator.clipboard
      .writeText(paths.join('\n'))
      .catch(() => fail(tr('sftp.fileMenuItems.failedToCopyPath'))),
});

export const fileKeys = { copy: modKey('C'), cut: modKey('X'), paste: modKey('V') };
