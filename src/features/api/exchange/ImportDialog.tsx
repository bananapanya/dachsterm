import { useEffect, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation, type MessageKey } from '../../../lib/i18n';
import { call, errorText, UserError } from '../../../lib/ipc';
import type { OpenCollection } from '../collections/model';
import { isCurl, parseCurl } from './curl';
import { SourcePicker } from '../../../components/SourcePicker';
import { useSource } from '../../../lib/useSource';
import type { OriginAccess } from '../request/useRequestOrigin';

type ImportSource = string | { brunoDirectory: string };
type Issue = { kind: string; location: string };
type Preview = {
  revision: string;
  changes: { kind: 'add' | 'update' | 'missing'; path: string }[];
  issues: Issue[];
};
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
  originAccess,
  dropPath,
  mergeRoot,
  collections,
  done,
  close,
}: {
  originAccess?: OriginAccess;
  dropPath?: string;
  mergeRoot?: string;
  collections: OpenCollection[];
  done: (root: string) => void;
  close: () => void;
}) {
  const t = useTranslation();
  const origin = useSource(originAccess?.vaultReady ?? (async () => true));
  const [source, setSource] = useState<'file' | 'url' | 'paste' | 'bruno'>(
    dropPath ? 'file' : 'paste',
  );
  const [bruno, setBruno] = useState('');
  const [text, setText] = useState(''),
    [url, setUrl] = useState(''),
    [root, setRoot] = useState('');
  const [busy, setBusy] = useState(!!dropPath),
    [error, setError] = useState('');
  const [merge, setMerge] = useState<{
    raw: string;
    sourceUrl: string | null;
    preview: Preview;
  } | null>(null);
  async function applyMerge() {
    if (!merge || !mergeRoot || busy) return;
    setBusy(true);
    setError('');
    try {
      await call('api_exchange_reimport', {
        root: mergeRoot,
        text: merge.raw,
        sourceUrl: merge.sourceUrl,
        revision: merge.preview.revision,
      });
      window.dispatchEvent(new Event('dachsterm-api-changed'));
      done(mergeRoot);
      close();
    } catch (e) {
      setError(errorText(e));
      setMerge(null);
    } finally {
      setBusy(false);
    }
  }
  const [report, setReport] = useState<Report | null>(null);
  useEffect(() => {
    if (!dropPath) return;
    let live = true;
    call<ImportSource>('api_exchange_read', { path: dropPath })
      .then(
        (value) => {
          if (!live) return;
          if (typeof value === 'string') setText(value);
          else {
            setBruno(value.brunoDirectory);
            setSource('bruno');
          }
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
      if (source === 'bruno') {
        const directory = await call<string | null>('api_collection_pick');
        if (directory) setBruno(directory);
      } else {
        const file = await call<ImportSource | null>('api_exchange_read');
        if (typeof file === 'string') setText(file);
      }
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
    if (source === 'url' && !origin.source) return;
    setBusy(true);
    setError('');
    try {
      const raw = (
        source === 'url'
          ? await call<string>('api_exchange_fetch', { url, source: origin.source })
          : text
      ).replace(/^\uFEFF/, '');
      if (mergeRoot) {
        const sourceUrl = source === 'url' ? url : null;
        const preview = await call<Preview>('api_exchange_reimport', {
          root: mergeRoot,
          text: raw,
          sourceUrl,
        });
        setMerge({ raw, sourceUrl, preview });
        return;
      }
      const environment = source !== 'bruno' && isEnvironment(raw);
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
            brunoDirectory: source === 'bruno' ? bruno : null,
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
      title={t(
        mergeRoot
          ? 'api.exchange.reimport'
          : report
            ? 'api.exchange.report'
            : 'api.exchange.import',
      )}
      close={() => {
        if (!busy) close();
      }}
    >
      {error && <p role="alert">{error}</p>}
      {merge ? (
        <>
          <p>{mergeRoot}</p>
          {!merge.preview.changes.length && <p>{t('api.exchange.noChanges')}</p>}
          <ul>
            {merge.preview.changes.map(({ kind, path }) => (
              <li key={path}>
                {t(`api.exchange.${kind}`)} · {path}
              </li>
            ))}
          </ul>
          {merge.preview.issues.length > 0 && (
            <ul>
              {merge.preview.issues.map((v, i) => (
                <li key={i}>
                  {t(issueKeys[v.kind] ?? 'api.exchange.unsupported')} · {v.location}
                </li>
              ))}
            </ul>
          )}
          <div className="form-actions">
            <button disabled={busy} onClick={close}>
              {t('common.cancel')}
            </button>
            <button
              className="primary"
              disabled={busy || !merge.preview.changes.length}
              onClick={() => void applyMerge()}
            >
              {t('api.exchange.mergeApply')}
            </button>
          </div>
        </>
      ) : report ? (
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
                setBruno('');
                setError('');
              }}
            >
              <option value="paste">{t('api.exchange.paste')}</option>
              <option value="file">{t('api.exchange.file')}</option>
              <option value="url">URL</option>
              {!mergeRoot && <option value="bruno">{t('api.exchange.brunoFolder')}</option>}
            </select>
          </label>
          {(source === 'file' || source === 'bruno') && (
            <button disabled={busy} onClick={() => void choose()}>
              {t(source === 'bruno' ? 'api.exchange.brunoFolder' : 'api.exchange.choose')}
            </button>
          )}
          {source === 'bruno' ? (
            <p>{bruno}</p>
          ) : source === 'url' ? (
            <>
              {originAccess && (
                <SourcePicker
                  source={origin}
                  profiles={originAccess.profiles}
                  live={originAccess.live}
                />
              )}
              <label>
                URL
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://"
                />
              </label>
            </>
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
          {mergeRoot ? (
            <p>{mergeRoot}</p>
          ) : env ? (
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
              disabled={
                busy ||
                (source === 'url' && !origin.source) ||
                !(source === 'bruno' ? bruno : source === 'url' ? url.trim() : text.trim())
              }
              onClick={() => void run()}
            >
              {t(mergeRoot ? 'api.exchange.previewChanges' : 'api.exchange.import')}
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
