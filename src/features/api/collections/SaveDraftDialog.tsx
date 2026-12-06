import { useEffect, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { RequestData } from '../request/model';
import type { DraftLocation } from '../request/useRequest';
import { folderName } from './model';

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
  const [name, setName] = useState(document.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    call<string[]>('api_collection_list').then(
      (items) => {
        if (!active) return;
        setRoots(items);
        setRoot(items.includes(initialRoot) ? initialRoot : (items[0] ?? ''));
      },
      (e) => active && setError(errorText(e)),
    );
    return () => {
      active = false;
    };
  }, [initialRoot]);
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
  async function browse(create: boolean) {
    const dir = await call<string | null>('api_collection_pick');
    if (!dir) return;
    const selected = await call<string>(create ? 'api_collection_create' : 'api_collection_open', {
      root: dir,
      name: folderName(dir),
    });
    setRoots((old) => Array.from(new Set([...old, selected])));
    setRoot(selected);
    window.dispatchEvent(new Event('dachsterm-api-changed'));
  }
  return (
    <Dialog size="small" title={t('api.saveRequest')} close={() => !busy && finish(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && root && name.trim())
            void perform(async () => {
              const path = await call<string>('api_request_create', {
                root,
                name: name.trim(),
                document,
              });
              finish({ root, path });
            });
        }}
      >
        <label>
          {t('api.collections')}
          <select value={root} onChange={(e) => setRoot(e.target.value)}>
            {roots.map((dir) => (
              <option key={dir} value={dir}>
                {dir}
              </option>
            ))}
          </select>
        </label>
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={() => void perform(() => browse(false))}>
            {t('api.openCollection')}
          </button>
          <button type="button" disabled={busy} onClick={() => void perform(() => browse(true))}>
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
