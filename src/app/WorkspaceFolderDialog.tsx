import { useState } from 'react';
import { Dialog } from '../components/Dialog';
import { useTranslation } from '../lib/i18n';
import { errorText } from '../lib/ipc';
import { composingEnter } from './WorkspaceSaveDialog';
import { cleanName, MAX_NAME } from './workspaceSnapshot';
import './namedWorkspaces.css';

/** The last part of a path, for a folder's first name. `/` stays itself. */
export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** "Add as a workspace folder": a name for one folder of a place, kept in the open workspace. */
export function WorkspaceFolderDialog({
  workspace,
  place,
  path,
  add,
  close,
}: {
  /** The open workspace's name. */
  workspace: string;
  /** The session's or shell's name. */
  place: string;
  path: string;
  /** Rejects with the reason it could not. */
  add: (name: string) => Promise<void>;
  close: () => void;
}) {
  const t = useTranslation();
  const [name, setName] = useState(() => folderName(path));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const clean = cleanName(name);
  const valid = !!clean && [...clean].length <= MAX_NAME;
  return (
    <Dialog
      title={t('app.workspaceFolderDialog.title')}
      description={t('app.workspaceFolderDialog.description', { name: workspace })}
      size="small"
      close={close}
      className="named-workspace"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return setError(t('app.workspaceListDialog.nameLength'));
          setBusy(true);
          add(clean).then(close, (failure: unknown) => {
            setError(errorText(failure));
            setBusy(false);
          });
        }}
      >
        {error && <p role="alert">{error}</p>}
        <label>
          {t('common.name')}
          <input
            value={name}
            autoFocus
            maxLength={200}
            onKeyDown={composingEnter}
            onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
          />
        </label>
        <dl className="named-workspace-place">
          <dt>{t('app.workspaceFolderDialog.place')}</dt>
          <dd>{place}</dd>
          <dt>{t('app.workspaceFolderDialog.path')}</dt>
          <dd>{path}</dd>
        </dl>
        <div className="form-actions">
          <button type="button" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="primary" disabled={busy}>
            {t('common.add')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
