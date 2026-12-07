import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { RequestData } from '../request/model';
import type { DraftLocation } from '../request/useRequest';
import {
  ensureDefaultCollection,
  foldersOf,
  recentRequestFolder,
  storeRequest,
  suggestRequestName,
} from './requestFolder';
import { folderName, type CollectionTree, type TreeItem } from './model';

// An empty root denotes the app-managed default. A custom collection is created only on submit.
const newCollection = ':new';

export default function SaveDraftDialog({
  initialRoot,
  initialParent,
  document,
  finish,
  copy,
}: {
  initialRoot: string;
  initialParent?: string;
  document: RequestData;
  finish(location: DraftLocation | null): void;
  copy?: boolean;
}) {
  const t = useTranslation();
  const [roots, setRoots] = useState<string[]>([]);
  const [root, setRoot] = useState('');
  const [parent, setParent] = useState('');
  const [folderList, setFolderList] = useState({ root: '', items: [] as TreeItem[] });
  const [name, setName] = useState(() => suggestRequestName(document));
  const [collectionName, setCollectionName] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const working = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    call<string[]>('api_collection_list').then(
      (items) => {
        if (!live) return;
        const recent = recentRequestFolder();
        const current =
          initialParent !== undefined && items.includes(initialRoot)
            ? { root: initialRoot, parent: initialParent }
            : recent && items.includes(recent.root)
              ? recent
              : { root: items.includes(initialRoot) ? initialRoot : '', parent: '' };
        setRoots(items);
        setRoot(current.root);
        setParent(current.parent);
        setReady(true);
      },
      (e) => {
        if (live) {
          setError(errorText(e));
          setReady(true);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [initialRoot, initialParent]);

  useEffect(() => {
    let live = true;
    if (root && root !== newCollection)
      call<CollectionTree>('api_tree', { root }).then(
        (tree) => {
          if (!live) return;
          const items = foldersOf(tree.items);
          setFolderList({ root, items });
          setParent((p) => (items.some((item) => item.path === p) ? p : ''));
        },
        (e) => live && setError(errorText(e)),
      );
    return () => {
      live = false;
    };
  }, [root]);

  function selectRoot(value: string) {
    setRoot(value);
    setParent('');
    setError('');
  }
  async function perform(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  function register(value: string) {
    setRoots((old) => [...new Set([...old, value])]);
    selectRoot(value);
    window.dispatchEvent(new Event('dachsterm-api-changed'));
  }
  async function submit() {
    let target = root;
    if (root === newCollection) {
      target = await call<string>('api_collection_new', { name: collectionName.trim() });
      register(target); // A request error can now be retried without creating the collection again.
    } else if (!root) {
      target = await ensureDefaultCollection();
      register(target);
    }
    finish(await storeRequest({ root: target, parent }, document, name.trim()));
  }
  const canSave =
    ready &&
    !!name.trim() &&
    (!root || (root === newCollection ? !!collectionName.trim() : folderList.root === root));
  return (
    <Dialog
      portal
      size="small"
      title={t(copy ? 'api.saveAs' : 'api.saveRequest')}
      close={() => !working.current && finish(null)}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) void perform(submit);
        }}
      >
        <label>
          {t('api.requestName')}
          <input
            value={name}
            disabled={busy}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t('api.collections')}
          <select
            value={root}
            disabled={busy || !ready}
            onChange={(e) => selectRoot(e.target.value)}
          >
            <option value="">
              {t('api.myRequests')} · {t('api.collectionDefaultParent')}
            </option>
            {roots.map((dir) => (
              <option key={dir} value={dir} title={dir}>
                {roots.some((other) => other !== dir && folderName(other) === folderName(dir))
                  ? dir
                  : folderName(dir)}
              </option>
            ))}
            <option value={newCollection}>{t('api.createCollection')}…</option>
          </select>
        </label>
        {root === newCollection ? (
          <label>
            {t('api.collectionName')}
            <input
              value={collectionName}
              disabled={busy}
              onChange={(e) => setCollectionName(e.target.value)}
            />
          </label>
        ) : (
          root && (
            <label>
              {t('api.destinationFolder')}
              <select
                value={parent}
                disabled={busy || folderList.root !== root}
                onChange={(e) => setParent(e.target.value)}
              >
                <option value="">{t('api.collectionRoot')}</option>
                {(folderList.root === root ? folderList.items : []).map((item) => (
                  <option key={item.path} value={item.path}>
                    {item.path}
                  </option>
                ))}
              </select>
            </label>
          )
        )}
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button
            className="start"
            type="button"
            disabled={busy || !ready}
            onClick={() =>
              void perform(async () => {
                const picked = await call<string | null>('api_collection_pick');
                if (picked) register(await call<string>('api_collection_open', { root: picked }));
              })
            }
          >
            {t('api.openCollection')}
          </button>
          <button type="button" disabled={busy} onClick={() => finish(null)}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy || !canSave}>
            {t('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
