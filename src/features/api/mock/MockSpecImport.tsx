import { useState } from 'react';
import { suggestRequestName } from '../collections/requestFolder';
import { ImportIssues, type Report } from '../exchange/ImportResults';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { RequestData } from '../request/model';
import { createMock, routeFromRequest, type Route } from './model';
import './specImport.css';

type Source = 'file' | 'url' | 'paste';
type Preview = { name: string; requests: RequestData[]; issues: Report['issues'] };
export function MockSpecImport({
  root,
  saved,
  close,
}: {
  root: string;
  saved: (name: string) => void;
  close: () => void;
}) {
  const t = useTranslation();
  const [routes, setRoutes] = useState<Route[]>([]);
  const [name, setName] = useState('');
  const [issues, setIssues] = useState<Report['issues']>([]);
  const [file, setFile] = useState('');
  const [source, setSource] = useState<Source>('file');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function select(next: Source) {
    setSource(next);
    setRoutes([]);
    setError('');
    setFile('');
  }

  async function preview(kind: Source) {
    setBusy(true);
    setError('');
    try {
      const source =
        kind === 'file'
          ? await call<{ text: string; name: string } | null>('api_exchange_read', {
              specOnly: true,
            })
          : kind === 'url'
            ? {
                text: await call<string>('api_exchange_fetch', { url: url.trim(), source: null }),
                name: '',
              }
            : { text, name: '' };
      if (!source) return;
      setRoutes([]);
      const result = await call<Preview>('api_exchange_mock_preview', {
        text: source.text,
        sourceUrl: kind === 'url' ? url.trim() : null,
      });
      setName(suggestRequestName({ name: result.name, method: 'GET', url: '' }));
      setIssues(result.issues);
      setFile(source.name);

      setRoutes(result.requests.map(routeFromRequest));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const actual = await createMock(root, name.trim(), routes);
      saved(actual);
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      portal
      title={t('api.mock.specTitle')}
      description={t('api.mock.specDescription')}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="api-mock-spec">
        <div className="api-mock-spec-sources" role="group" aria-label={t('api.exchange.source')}>
          {(['file', 'url', 'paste'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={source === kind}
              disabled={busy}
              onClick={() => select(kind)}
            >
              {kind === 'url'
                ? 'URL'
                : t(kind === 'file' ? 'api.exchange.file' : 'api.mock.specPaste')}
            </button>
          ))}
        </div>
        {source === 'file' && (
          <button disabled={busy} onClick={() => void preview('file')}>
            {t('api.mock.specFile')}
          </button>
        )}
        {source === 'paste' && (
          <textarea
            aria-label={t('api.mock.specPaste')}
            rows={5}
            spellCheck={false}
            disabled={busy}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setRoutes([]);
            }}
          />
        )}
        {source === 'url' && (
          <label>
            URL
            <input
              type="url"
              spellCheck={false}
              disabled={busy}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setRoutes([]);
              }}
            />
          </label>
        )}
        {source !== 'file' && (
          <button
            disabled={busy || !(source === 'url' ? url : text).trim()}
            onClick={() => void preview(source)}
          >
            {t('api.mock.specPreview')}
          </button>
        )}
        {file && <small>{file}</small>}
        {routes.length > 0 && (
          <>
            <label>
              {t('api.mock.specName')}
              <input disabled={busy} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <ImportIssues issues={issues} />
            <strong>{t('api.mock.specCount', { count: routes.length })}</strong>
            <ul>
              {routes.map((route, i) => (
                <li key={i}>
                  <b>{route.method}</b>
                  <code>{route.path}</code>
                  {route.soapVersion && (
                    <small>
                      SOAP {route.soapVersion} · {route.soapOperation}
                    </small>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="form-actions">
        <button type="button" disabled={busy} onClick={close}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!routes.length || !name.trim() || busy}
          onClick={() => void save()}
        >
          {t('api.mock.specSave')}
        </button>
      </div>
    </Dialog>
  );
}
