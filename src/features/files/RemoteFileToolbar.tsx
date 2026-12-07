import { tr } from '../../lib/i18n';
import { FileAction } from './fileTree';

type Props = {
  up: () => void;
  reload: () => void;
  working: boolean;
  canPaste: boolean;
  paste: () => void;
  create: (kind: 'mkdir' | 'newfile') => void;
  upload: (mode: 'files' | 'folders') => void;
};

export function RemoteFileToolbar({ up, reload, working, canPaste, paste, create, upload }: Props) {
  return (
    <div className="file-actions" role="group" aria-label={tr('sftp.filePanel.fileOperation')}>
      <FileAction label={tr('sftp.filePanel.parentFolder')} icon="up" onClick={up} />
      <FileAction label={tr('sftp.filePanel.refreshFiles')} icon="refresh" onClick={reload} />
      <span className="file-actions-gap" />
      <FileAction label={tr('common.folder')} icon="folderPlus" onClick={() => create('mkdir')} />
      <FileAction
        label={tr('sftp.filePanel.newFile')}
        icon="filePlus"
        disabled={working}
        onClick={() => create('newfile')}
      />
      <span className="file-actions-gap" />
      <FileAction
        label={tr('sftp.filePanel.uploadFile')}
        icon="upload"
        onClick={() => upload('files')}
      />
      <FileAction
        label={tr('sftp.filePanel.uploadFolder')}
        icon="uploadFolder"
        onClick={() => upload('folders')}
      />
      <span className="file-actions-gap" />
      <FileAction
        label={tr('common.paste')}
        icon="paste"
        disabled={!canPaste || working}
        onClick={paste}
      />
    </div>
  );
}
