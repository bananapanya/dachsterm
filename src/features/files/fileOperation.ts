import { tr } from '../../lib/i18n';
import type { RemoteFileOperation } from './remoteFileOperation';
/** What a file dialog is called and what its main button says, for each file operation. */
export type OperationText = {
  title: string;
  /** The primary button. */
  action: string;
  /** The action deletes or replaces data, so the button is drawn as a warning. */
  danger?: boolean;
};

/** Names shared by the remote and local file dialogs. */
export function operationText(
  operation: RemoteFileOperation['kind'],
  count: number,
): OperationText {
  switch (operation) {
    case 'mkdir':
      return { title: tr('sftp.fileOperation.newFolder'), action: tr('sftp.fileOperation.create') };
    case 'newfile':
      return { title: tr('sftp.fileOperation.newFile'), action: tr('sftp.fileOperation.create') };
    case 'rename':
      return { title: tr('sftp.fileOperation.rename'), action: tr('sftp.fileOperation.change') };
    case 'chmod':
      return {
        title:
          count > 1
            ? tr('sftp.fileOperation.itemsPermissionChanged', { count })
            : tr('sftp.fileOperation.permissionChanged'),
        action: tr('sftp.fileOperation.apply'),
      };
    case 'compress':
      return {
        title: tr('sftp.fileOperation.compress'),
        action: tr('sftp.fileOperation.compress'),
      };
    case 'extract':
      return {
        title: tr('sftp.fileOperation.decompress'),
        action: tr('sftp.fileOperation.extract'),
      };
    case 'edit':
      return {
        title: tr('sftp.fileOperation.externalEditor'),
        action: tr('sftp.fileOperation.edit'),
      };
    case 'delete':
      return {
        title: count > 1 ? tr('sftp.fileOperation.itemsDeleted', { count }) : tr('common.delete'),
        action: tr('common.delete'),
        danger: true,
      };
    case 'overwrite':
      return {
        title: tr('sftp.fileOperation.overwriteRemoteFile'),
        action: tr('sftp.fileOperation.overwrite'),
        danger: true,
      };
    case 'saveAs':
      return {
        title: tr('sftp.fileOperation.uploadWithDifferentName'),
        action: tr('common.upload'),
      };
    case 'discard':
      return {
        title: tr('sftp.fileOperation.deleteTransferHistory'),
        action: tr('common.delete'),
        danger: true,
      };
  }
}
