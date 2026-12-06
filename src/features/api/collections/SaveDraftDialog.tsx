import { useEffect, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { RequestData } from '../request/model';
import type { DraftLocation } from '../request/useRequest';
import NewCollectionDialog from './NewCollectionDialog';
import { foldersOf, storeRequest } from './requestFolder';
import { folderName, type CollectionTree, type TreeItem } from './model';

export default function SaveDraftDialog({
  initialRoot,
  document,
  finish,
}: {
  initialRoot: string;
  document: RequestData;
  finish(location: DraftLocation | null): void;
}) {
  const t = useTranslation();
  const [roots, setRoots] = useState<string[]>([]);
  const [root, setRoot] = useState(initialRoot);
  const [folder, setFolder] = useState({ root: '', parent: '' });
  const [folderList, setFolderList] = useState({ root: '', items: [] as TreeItem[] });
  const parent = root === folder.root ? folder.parent : '';
  const folders = root === folderList.root ? folderList.items : [];
  const [name, setName] = useState(document.name);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    call<string[]>('api_collection_list').then(
      (items) => {
        if (!active) return;
        setRoots((current) => [...new Set([...items, ...current])]);
        setRoot((current) => {
          if (current && current !== initialRoot) return current;
          return items.includes(initialRoot) ? initialRoot : (items[0] ?? '');
        });
      },
      (e) => active && setError(errorText(e)),
    );
    return () => {
      active = false;
    };
  }, [initialRoot]);
  useEffect(() => {
    let live = true;
    if (root)
      call<CollectionTree>('api_tree', { root }).then(
        (tree) => live && setFolderList({ root, items: foldersOf(tree.items) }),
        (e) => live && setError(errorText(e)),
      );
    return () => {
      live = false;
    };
  }, [root]);
  async function perform(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function selectRoot(selected: string) {
    setRoots((old) => Array.from(new Set([...old, selected])));
    setRoot(selected);
  }
  async function browse() {
    const root = await call<string | null>('api_collection_pick');
    if (root) {
      selectRoot(await call<string>('api_collection_open', { root }));
      window.dispatchEvent(new Event('dachsterm-api-changed'));
    }
  }
  if (creating)
    return (
      <NewCollectionDialog
        cancel={() => setCreating(false)}
        created={(selected) => {
          selectRoot(selected);
          setCreating(false);
        }}
      />
    );
  return (
    <Dialog size="small" title={t('api.saveRequest')} close={() => !busy && finish(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && root && name.trim())
            void perform(async () => {
              finish(await storeRequest({ root, parent }, document, name.trim()));
            });
        }}
      >
        <label>
          {t('api.collections')}
          <select value={root} onChange={(e) => setRoot(e.target.value)}>
            {roots.map((dir) => (
              <option key={dir} value={dir} title={dir}>
                {roots.some((other) => other !== dir && folderName(other) === folderName(dir))
                  ? dir
                  : folderName(dir)}
              </option>
            ))}
          </select>
        </label>
        {root && (
          <label>
            {t('api.destinationFolder')}
            <select value={parent} onChange={(e) => setFolder({ root, parent: e.target.value })}>
              <option value="">{t('api.collectionRoot')}</option>
              {folders.map((item) => (
                <option key={item.path} value={item.path}>
                  {item.path}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="api-collection-links">
          <button type="button" disabled={busy} onClick={() => void perform(browse)}>
            {t('api.openCollection')}
          </button>
          <button type="button" disabled={busy} onClick={() => setCreating(true)}>
            {t('api.createCollection')}
          </button>
        </div>
        <label>
          {t('common.name')}
          <input
            value={name}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={() => finish(null)}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy || !root || !name.trim()}>
            {t('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
