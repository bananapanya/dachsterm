import { tr } from '../../lib/i18n';
/** What a file dialog is called and what its main button says, for each file operation. */
export type OperationText = {
  title: string;
  /** The primary button. */
  action: string;
  /** The action deletes or replaces data, so the button is drawn as a warning. */
  danger?: boolean;
};

/**
 * Names the dialog after what it does ("새 폴더", "3개 항목 삭제") instead of a generic title.
 * `operation` is the file panel's operation; a queued transfer or a pending edit carries its id
 * after a colon, which does not change the text.
 */
export function operationText(operation: string, count: number): OperationText {
  switch (operation.split(':')[0]) {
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
    default:
      return {
        title: tr('sftp.fileOperation.fileOperation'),
        action: tr('sftp.fileOperation.apply'),
      };
  }
}
