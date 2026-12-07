import { useEffect, useState } from 'react';
import { defaultChoice, Dialog } from '../../../components/Dialog';
import { tr, useTranslation, type MessageKey } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { ApiRow, TreeAction } from './model';

export type CollectionForm =
  | {
      kind: 'name';
      title: MessageKey;
      initial: string;
      description?: string;
      action: MessageKey;
      submit(name: string): Promise<void>;
    }
  | { kind: 'delete'; row: ApiRow; submit(): Promise<void> }
  | { kind: 'source'; row: ApiRow };

export function itemNameForm(
  row: ApiRow,
  kind: 'rename' | 'duplicate',
  apply: (root: string, action: TreeAction) => Promise<void>,
): CollectionForm {
  const title = kind === 'rename' ? 'api.rename' : 'api.duplicate';
  return {
    kind: 'name',
    title,
    action: title,
    initial: kind === 'rename' ? row.name : tr('api.copyName', { name: row.name }),
    submit: (name) => apply(row.root, { kind, path: row.path, name }),
  };
}

function SourceDialog({ row, close }: { row: ApiRow; close(): void }) {
  const t = useTranslation();
  const [source, setSource] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const path = row.path || 'collection.json';
  useEffect(() => {
    let version = 0;
    function read() {
      const request = ++version;
      call<string>('api_item_read', { root: row.root, path }).then(
        (text) => {
          if (request !== version) return;
          setSource(text);
          setProblem('');
        },
        (error: unknown) => {
          if (request !== version) return;
          setSource(null);
          setProblem(errorText(error));
        },
      );
    }
    read();
    window.addEventListener('focus', read);
    return () => {
      version++;
      window.removeEventListener('focus', read);
    };
  }, [row.root, path]);
  const filename = row.kind === 'folder' ? path + '/folder.json' : path;
  return (
    <Dialog portal title={t('api.source')} description={filename} close={close}>
      {problem ? (
        <p role="alert">{problem}</p>
      ) : source === null ? (
        <p role="status">{t('api.reading')}</p>
      ) : (
        <pre className="api-source">{source}</pre>
      )}
      <div className="form-actions">
        <button onClick={close}>{t('common.close')}</button>
      </div>
    </Dialog>
  );
}

export function CollectionDialog({ form, close }: { form: CollectionForm; close(): void }) {
  const t = useTranslation();
  const [name, setName] = useState(form.kind === 'name' ? form.initial : '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (form.kind === 'source') return <SourceDialog row={form.row} close={close} />;
  const deleting = form.kind === 'delete';
  const cancel = () => {
    if (!busy) close();
  };
  return (
    <Dialog
      portal
      size="small"
      close={cancel}
      title={deleting ? t('api.deleteItem', { name: form.row.name }) : t(form.title)}
      description={deleting ? form.row.path : form.description}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || (!deleting && !name.trim())) return;
          setBusy(true);
          form.submit(name.trim()).then(close, (error: unknown) => {
            setProblem(errorText(error));
            setBusy(false);
          });
        }}
      >
        {problem && <p role="alert">{problem}</p>}
        {deleting ? (
          <p>{t(form.row.kind === 'folder' ? 'api.deleteFolder' : 'api.deleteRequest')}</p>
        ) : (
          <label>
            {t('common.name')}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  (event.nativeEvent.isComposing || event.keyCode === 229)
                )
                  event.preventDefault();
              }}
            />
          </label>
        )}
        <div className="form-actions">
          <button
            type="button"
            ref={deleting ? defaultChoice : undefined}
            onClick={cancel}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className={deleting ? 'danger' : 'primary'}
            disabled={busy || (!deleting && !name.trim())}
          >
            {t(deleting ? 'common.delete' : form.action)}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
