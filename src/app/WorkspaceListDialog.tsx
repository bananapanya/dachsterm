import { useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { getLocale, useTranslation } from '../lib/i18n';
import { errorText } from '../lib/ipc';
import type { NamedFolder } from '../lib/workspaceFolders';
import { composingEnter } from './WorkspaceSaveDialog';
import {
  cleanName,
  MAX_NAME,
  type NamedWorkspace,
  type NamedWorkspaceEntry,
  type SavedNode,
} from './workspaceSnapshot';
import './namedWorkspaces.css';

const countTabs = (node: SavedNode): number =>
  node.type === 'group' ? node.tabs.length : node.children.reduce((n, c) => n + countTabs(c), 0);
const when = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(getLocale() === 'en' ? 'en-US' : 'ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

type Mode = 'view' | 'rename' | 'remove';

/** The saved workspaces: open one, rename it, delete it, or drop one of its named folders. */
export function WorkspaceListDialog({
  entries,
  load,
  open,
  rename,
  remove,
  removeFolder,
  close,
}: {
  entries: readonly NamedWorkspaceEntry[];
  load: (id: string) => Promise<NamedWorkspace>;
  open: (id: string) => void;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Absent where named folders are not kept. */
  removeFolder?: (id: string, folder: NamedFolder) => Promise<void>;
  close: () => void;
}) {
  const t = useTranslation();
  const [picked, setChosen] = useState(entries[0]?.id ?? '');
  // A deleted workspace leaves the list; the first one is chosen then.
  const chosen = entries.some((e) => e.id === picked) ? picked : (entries[0]?.id ?? '');
  const [detail, setDetail] = useState<NamedWorkspace | string | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const entry = entries.find((e) => e.id === chosen);
  useEffect(() => {
    if (!chosen) return;
    let alive = true;
    load(chosen).then(
      (workspace) => alive && setDetail(workspace),
      (e: unknown) => alive && setDetail(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [chosen, load, entries]);
  const act = (work: Promise<void>) =>
    work.then(
      () => setMode('view'),
      (e: unknown) => setError(errorText(e)),
    );
  const loaded = typeof detail === 'object' && detail?.id === chosen ? detail : null;
  if (!entries.length)
    return (
      <Dialog title={t('app.workspaceListDialog.title')} size="small" close={close}>
        <p>
          {t.parts('app.workspaceListDialog.empty', {
            save: <q>{t('app.workspaceItems.save')}</q>,
          })}
        </p>
        <div className="form-actions">
          <button onClick={close}>{t('common.close')}</button>
        </div>
      </Dialog>
    );
  return (
    <Dialog
      title={t('app.workspaceListDialog.title')}
      size="medium"
      close={close}
      className="named-workspace"
    >
      {error && <p role="alert">{error}</p>}
      <fieldset>
        <legend>{t('app.workspaceListDialog.saved')}</legend>
        {entries.map((e) => (
          <label className="checkbox named-workspace-entry" key={e.id}>
            <input
              type="radio"
              name="named-workspace"
              checked={e.id === chosen}
              onChange={() => {
                setChosen(e.id);
                setMode('view');
                setError('');
              }}
            />
            <span>{e.name}</span>
            <small>{when(e.updated)}</small>
          </label>
        ))}
      </fieldset>
      {typeof detail === 'string' && <p role="alert">{detail}</p>}
      {loaded && (
        <section aria-label={t('app.workspaceListDialog.contents')}>
          <p className="field-help">
            {t('app.workspaceListDialog.counts', {
              tabs: countTabs(loaded.data.root),
              folders: loaded.data.folders.length,
            })}
          </p>
          {removeFolder && loaded.data.folders.length > 0 && (
            <ul className="named-workspace-list">
              {loaded.data.folders.map((folder) => (
                <li key={`${folder.place.kind}:${folder.path}`}>
                  <span>
                    {folder.name} · {folder.path}
                  </span>
                  <button
                    type="button"
                    onClick={() => void act(removeFolder(loaded.id, folder))}
                    aria-label={t('app.workspaceListDialog.removeFolderLabel', {
                      name: folder.name,
                    })}
                  >
                    {t('app.workspaceListDialog.removeFolder')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {mode === 'rename' && entry && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = cleanName(name);
            if (!clean || [...clean].length > MAX_NAME)
              return setError(t('app.workspaceListDialog.nameLength'));
            void act(rename(entry.id, clean));
          }}
        >
          <label>
            {t('app.workspaceListDialog.newName')}
            <input
              value={name}
              autoFocus
              onKeyDown={composingEnter}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="form-actions">
            <button type="button" onClick={() => setMode('view')}>
              {t('common.cancel')}
            </button>
            <button className="primary">{t('app.workspaceListDialog.rename')}</button>
          </div>
        </form>
      )}
      {mode === 'remove' && entry && (
        <>
          <p role="alert">{t('app.workspaceListDialog.deleteConfirm', { name: entry.name })}</p>
          <div className="form-actions">
            <button onClick={() => setMode('view')}>{t('common.cancel')}</button>
            <button className="danger" onClick={() => void act(remove(entry.id))}>
              {t('common.delete')}
            </button>
          </div>
        </>
      )}
      {mode === 'view' && (
        <div className="form-actions">
          <button
            onClick={() => {
              setName(entry?.name ?? '');
              setError('');
              setMode('rename');
            }}
            disabled={!loaded}
          >
            {t('app.workspaceListDialog.renameMenu')}
          </button>
          <button onClick={() => setMode('remove')} disabled={!entry}>
            {t('app.workspaceListDialog.deleteMenu')}
          </button>
          <button className="primary" onClick={() => open(chosen)} disabled={!loaded}>
            {t('common.open')}
          </button>
        </div>
      )}
    </Dialog>
  );
}
