import { useEffect, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation, type MessageKey } from '../../../lib/i18n';
import { call, errorText, UserError } from '../../../lib/ipc';
import type { OpenCollection } from '../collections/model';
import { isCurl, parseCurl } from './curl';

type Issue = { kind: string; location: string };
type Report = {
  root: string;
  folders: number;
  requests: number;
  environments: number;
  renamed: { from: string; to: string }[];
  issues: Issue[];
};
const issueKeys: Record<string, MessageKey> = {
  auth: 'api.exchange.issueAuth',
  script: 'api.exchange.issueScript',
  secret: 'api.exchange.issueSecret',
  reference: 'api.exchange.issueRef',
  body: 'api.request.body',
  parameter: 'api.request.params',
  security: 'api.request.auth',
  server: 'api.exchange.server',
  item: 'api.request.request',
  example: 'api.request.example',
  tag: 'api.exchange.tag',
  variable: 'api.exchange.variable',
};
function isEnvironment(text: string) {
  if (!text.trimStart().startsWith('{')) return false;
  try {
    const doc = JSON.parse(text);
    return (
      doc?._postman_variable_scope === 'environment' ||
      (typeof doc?.name === 'string' && Array.isArray(doc.values) && !doc.item)
    );
  } catch {
    return false;
  }
}
export function ImportDialog({
  dropPath,
  collections,
  done,
  close,
}: {
  dropPath?: string;
  collections: OpenCollection[];
  done: (root: string) => void;
  close: () => void;
}) {
  const t = useTranslation();
  const [source, setSource] = useState<'file' | 'url' | 'paste'>(dropPath ? 'file' : 'paste');
  const [text, setText] = useState(''),
    [url, setUrl] = useState(''),
    [root, setRoot] = useState('');
  const [busy, setBusy] = useState(!!dropPath),
    [error, setError] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  useEffect(() => {
    if (!dropPath) return;
    let live = true;
    call<string>('api_exchange_read', { path: dropPath })
      .then(
        (value) => {
          if (live) setText(value);
        },
        (e) => {
          if (live) setError(errorText(e));
        },
      )
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [dropPath]);
  async function choose() {
    setBusy(true);
    setError('');
    try {
      const file = await call<string | null>('api_exchange_read');
      if (file !== null) setText(file);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const roots = collections.filter((c) => c.tree);
  const destination = root || roots[0]?.root;
  const env = source !== 'url' && isEnvironment(text);
  async function run() {
    setBusy(true);
    setError('');
    try {
      const raw = (
        source === 'url' ? await call<string>('api_exchange_fetch', { url }) : text
      ).replace(/^\uFEFF/, '');
      const environment = isEnvironment(raw);
      if (environment && !destination) throw new UserError(t('api.exchange.needCollection'));
      if (environment && source === 'url') {
        setText(raw);
        setSource('paste');
        return;
      }
      const parsed = isCurl(raw) ? parseCurl(raw) : null;
      const directory = environment ? null : await call<string | null>('api_collection_pick');
      if (!directory && !environment) return;
      const result = parsed
        ? await call<Report>('api_exchange_import_curl', { directory, document: parsed.document })
        : await call<Report>('api_exchange_import', {
            text: raw,
            directory,
            root: environment ? destination : null,
            sourceUrl: source === 'url' ? url : null,
          });
      if (parsed)
        result.issues.push(
          ...parsed.issues.map((location) => ({ kind: 'secret', location })),
          ...parsed.omitted.map((location) => ({ kind: 'option', location })),
        );
      setReport(result);
      setText('');
      done(result.root);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={t(report ? 'api.exchange.report' : 'api.exchange.import')}
      close={() => {
        if (!busy) close();
      }}
    >
      {error && <p role="alert">{error}</p>}
      {report ? (
        <>
          <p>
            {t('api.exchange.counts', {
              requests: report.requests,
              folders: report.folders,
              environments: report.environments,
            })}
          </p>
          <p>{report.root}</p>
          {!!report.renamed.length && (
            <>
              <h3>{t('api.exchange.renamed')}</h3>
              <ul>
                {report.renamed.map((r, i) => (
                  <li key={i}>
                    {r.from} → {r.to}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!!report.issues.length && (
            <>
              <h3>{t('api.exchange.issues')}</h3>
              <ul>
                {report.issues.map((r, i) => (
                  <li key={i}>
                    {t(issueKeys[r.kind] ?? 'api.exchange.unsupported')} · {r.location}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="form-actions">
            <button onClick={close}>{t('common.close')}</button>
          </div>
        </>
      ) : (
        <>
          <label>
            {t('api.exchange.source')}
            <select
              disabled={busy}
              value={source}
              onChange={(e) => {
                setSource(e.target.value as typeof source);
                setText('');
                setError('');
              }}
            >
              <option value="paste">{t('api.exchange.paste')}</option>
              <option value="file">{t('api.exchange.file')}</option>
              <option value="url">URL</option>
            </select>
          </label>
          {source === 'file' && (
            <button disabled={busy} onClick={() => void choose()}>
              {t('api.exchange.choose')}
            </button>
          )}
          {source === 'url' ? (
            <label>
              URL
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
            </label>
          ) : (
            <label>
              {t('api.exchange.definition')}
              <textarea
                readOnly={source === 'file'}
                spellCheck={false}
                rows={7}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          )}
          {env ? (
            <label>
              {t('api.collections')}
              <select value={destination ?? ''} onChange={(e) => setRoot(e.target.value)}>
                {roots.map((c) => (
                  <option key={c.root} value={c.root}>
                    {c.tree?.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>{t('api.exchange.destination')}</p>
          )}
          <div className="form-actions">
            <button disabled={busy} onClick={close}>
              {t('common.cancel')}
            </button>
            <button
              className="primary"
              disabled={busy || !(source === 'url' ? url.trim() : text.trim())}
              onClick={() => void run()}
            >
              {t('api.exchange.import')}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
export async function exportPostman(root: string) {
  const text = await call<string>('api_exchange_export', { root });
  await call('api_exchange_save', { text });
}
