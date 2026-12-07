import './import.css';
import { ImportReport, MergePreview, type Preview, type Report } from './ImportResults';
import { useFileDrop } from '../../../lib/fileDrop';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText, UserError } from '../../../lib/ipc';
import { folderName, type OpenCollection } from '../collections/model';
import { isCurl, parseCurl } from './curl';
import { SourcePicker } from '../../../components/SourcePicker';
import { useSource } from '../../../lib/useSource';
import type { OriginAccess } from '../request/useRequestOrigin';

type ImportSource = { name: string; text: string } | { brunoDirectory: string };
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
  const [source, setSource] = useState<'file' | 'url' | 'paste' | 'bruno'>('file');
  const [bruno, setBruno] = useState('');
  const [filename, setFilename] = useState('');
  const [pasted, setPasted] = useState(''),
    [fileText, setFileText] = useState(''),
    [url, setUrl] = useState(''),
    [root, setRoot] = useState('');
  const text = source === 'paste' ? pasted : fileText;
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
  const [inputPath, setInputPath] = useState(dropPath ? { path: dropPath } : null);
  const fileZone = useRef<HTMLDivElement>(null);
  const over = useFileDrop(
    fileZone,
    (paths) => {
      if (paths.length === 1) {
        setError('');
        setBusy(true);
        setInputPath({ path: paths[0] });
      } else setError(t('api.exchange.oneFile'));
    },
    !busy && !report && !merge,
  );
  useEffect(() => {
    if (!inputPath) return;
    let live = true;
    call<ImportSource>('api_exchange_read', { ...inputPath, specOnly: !!mergeRoot })
      .then(
        (value) => {
          if (!live) return;
          if ('text' in value) {
            setFileText(value.text);
            setFilename(value.name);
            setSource('file');
            setBruno('');
          } else {
            setBruno(value.brunoDirectory);
            setFilename('');
            setFileText('');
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
  }, [inputPath, mergeRoot]);
  async function choose(folder = false) {
    setBusy(true);
    setError('');
    try {
      if (folder) {
        const directory = await call<string | null>('api_collection_pick');
        if (directory) {
          setBruno(directory);
          setSource('bruno');
          setFileText('');
          setFilename('');
        }
      } else {
        const file = await call<ImportSource | null>('api_exchange_read', {
          specOnly: !!mergeRoot,
        });
        if (file && 'text' in file) {
          setFileText(file.text);
          setBruno('');
          setFilename(file.name);
          setSource('file');
        }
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
        setPasted(raw);
        setSource('paste');
        return;
      }
      const parsed = isCurl(raw) ? parseCurl(raw) : null;
      const directory = null;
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
      setPasted('');
      setFileText('');
      done(result.root);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      portal
      className={mergeRoot ? 'api-import-dialog api-reimport-dialog' : 'api-import-dialog'}
      description={
        mergeRoot
          ? t('api.exchange.updateTarget', {
              name:
                collections.find((c) => c.root === mergeRoot)?.tree?.name ?? folderName(mergeRoot),
            })
          : undefined
      }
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
        <MergePreview
          preview={merge.preview}
          busy={busy}
          back={() => setMerge(null)}
          apply={() => void applyMerge()}
        />
      ) : report ? (
        <ImportReport
          report={report}
          collection={
            collections.find((c) => c.root === report.root)?.tree?.name ?? folderName(report.root)
          }
          close={close}
        />
      ) : (
        <>
          <div className="api-import-source" role="group" aria-label={t('api.exchange.source')}>
            {(['file', 'url', 'paste'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={source === kind || (source === 'bruno' && kind === 'file')}
                disabled={busy}
                onClick={() => {
                  setSource(kind === 'file' && bruno ? 'bruno' : kind);
                  setError('');
                }}
              >
                {kind === 'url'
                  ? 'URL'
                  : t(kind === 'file' ? 'api.exchange.file' : 'api.exchange.paste')}
              </button>
            ))}
          </div>
          {source === 'bruno' || source === 'file' ? (
            <div ref={fileZone} className="api-import-file" data-over={over}>
              <strong>
                {filename ||
                  (bruno && folderName(bruno)) ||
                  t(mergeRoot ? 'api.exchange.specFile' : 'api.exchange.filePrompt')}
              </strong>
              {!mergeRoot && <span>{t('api.exchange.formats')}</span>}
              <button type="button" disabled={busy} onClick={() => void choose()}>
                {t('api.exchange.choose')}
              </button>
              {!mergeRoot && (
                <details>
                  <summary>{t('api.exchange.folderImport')}</summary>
                  <button type="button" disabled={busy} onClick={() => void choose(true)}>
                    {t('api.exchange.brunoFolder')}
                  </button>
                </details>
              )}
            </div>
          ) : source === 'url' ? (
            <>
              <label>
                {mergeRoot ? t('api.exchange.specUrl') : 'URL'}
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://"
                />
              </label>
              {originAccess && (
                <details className="api-import-connection">
                  <summary>{t('api.origin.connection')}</summary>
                  <SourcePicker
                    labels={{
                      legend: t('api.origin.connection'),
                      local: t('api.request.local'),
                      remote: t('api.origin.throughSsh'),
                    }}
                    source={origin}
                    profiles={originAccess.profiles}
                    live={originAccess.live}
                  />
                </details>
              )}
            </>
          ) : (
            <label>
              {t(mergeRoot ? 'api.exchange.specText' : 'api.exchange.definition')}
              <textarea
                spellCheck={false}
                rows={mergeRoot ? 5 : 7}
                value={text}
                onChange={(e) => setPasted(e.target.value)}
              />
            </label>
          )}
          {!mergeRoot && env ? (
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
          ) : null}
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
