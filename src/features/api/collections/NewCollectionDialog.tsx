import { useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import './newCollection.css';

/** An API collection is a new named folder inside the chosen parent. */
export default function NewCollectionDialog({
  created,
  cancel,
}: {
  created: (root: string) => void;
  cancel: () => void;
}) {
  const t = useTranslation();
  const [name, setName] = useState('');
  const [parent, setParent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog portal size="small" title={t('api.createCollection')} close={() => !busy && cancel()}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = name.trim();
          if (value)
            void act(async () => {
              const root = await call<string>('api_collection_new', { name: value, parent });
              window.dispatchEvent(new Event('dachsterm-api-changed'));
              created(root);
            });
        }}
      >
        <label>
          {t('api.collectionName')}
          <input
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229))
                e.preventDefault();
            }}
          />
        </label>
        <fieldset className="api-collection-parent">
          <legend>{t('api.collectionLocation')}</legend>
          <output>
            {[parent ?? t('api.collectionDefaultParent'), name.trim()].filter(Boolean).join(' › ')}
          </output>
          <div>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const selected = await call<string | null>('api_collection_pick', {
                    purpose: 'parent',
                  });
                  if (selected) setParent(selected);
                })
              }
            >
              {t('api.collectionChangeParent')}
            </button>
            {parent && (
              <button type="button" disabled={busy} onClick={() => setParent(null)}>
                {t('api.collectionUseDefault')}
              </button>
            )}
          </div>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button disabled={busy} type="button" onClick={cancel}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy || !name.trim()}>
            {t('api.create')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
