import { ContextMenu, type MenuPoint } from '../../components/ContextMenu';
import { tr } from '../../lib/i18n';
import { copyPathsItem, fileKeys } from './fileMenuItems';
import type { FileEntry } from './fileList';
import type { useFileTree } from './fileTree';

export type SelectionAction = 'edit' | 'rename' | 'chmod' | 'compress' | 'extract' | 'delete';

type Props = {
  at: MenuPoint;
  close: () => void;
  selection: FileEntry[];
  selectedPaths: string[];
  isFtp: boolean;
  working: boolean;
  canPaste: boolean;
  tree: Pick<ReturnType<typeof useFileTree>, 'folderMenu' | 'fileMenu'>;
  open: (action: SelectionAction) => void;
  openDefault: () => void;
  download: () => void;
  copy: (operation: 'copy' | 'move') => void;
  paste: () => void;
  setError: (error: string) => void;
};

export function RemoteFileMenu({
  at,
  close,
  selection,
  selectedPaths,
  isFtp,
  working,
  canPaste,
  tree: { fileMenu, folderMenu },
  open,
  openDefault,
  download,
  copy,
  paste,
  setError,
}: Props) {
  const single = selection.length === 1 ? selection[0] : undefined;
  const singleFile = single && !single.directory ? selectedPaths[0] : undefined;
  return (
    <ContextMenu
      label={tr('sftp.filePanel.fileOperation')}
      at={at}
      close={close}
      items={[
        {
          label: tr('sftp.filePanel.download'),
          disabled: working,
          run: download,
        },
        ...fileMenu(
          singleFile,
          isFtp ? undefined : () => open('edit'),
          isFtp ? undefined : openDefault,
        ),
        {
          label: tr('sftp.filePanel.rename3'),
          shortcut: 'F2',
          separated: true,
          disabled: !single || working,
          run: () => open('rename'),
        },
        {
          label: tr('sftp.filePanel.permissions2'),
          disabled: working,
          run: () => open('chmod'),
        },
        {
          label: tr('common.copy'),
          shortcut: fileKeys.copy,
          separated: true,
          run: () => void copy('copy'),
        },
        {
          label: tr('common.cut'),
          shortcut: fileKeys.cut,
          run: () => void copy('move'),
        },
        {
          label: tr('common.paste'),
          shortcut: fileKeys.paste,
          disabled: !canPaste,
          run: paste,
        },
        copyPathsItem(selectedPaths, setError),
        ...folderMenu(single?.directory ? selectedPaths[0] : undefined),
        // Archives are made and opened on the server, which FTP cannot ask for.
        ...(isFtp
          ? []
          : [
              {
                label: tr('sftp.filePanel.compress'),
                separated: true,
                run: () => open('compress'),
              },
            ]),
        ...(isFtp || !singleFile
          ? []
          : [{ label: tr('sftp.filePanel.decompress'), run: () => open('extract') }]),
        {
          label: tr('common.delete'),
          shortcut: fileKeys.delete,
          separated: true,
          danger: true,
          run: () => open('delete'),
        },
      ]}
    />
  );
}
