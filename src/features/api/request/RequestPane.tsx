import { contentType, responseBytes, responseText } from '../response/responseModel';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { Icon } from '../../../components/Icon';
import { ResizeHandle } from '../../../components/ResizeHandle';
import { useTranslation } from '../../../lib/i18n';
import { TemplateEditor } from '../variables/TemplateEditor';
import { EnvironmentSelector } from '../variables/EnvironmentSelector';
import { useSelectedEnvironment, useVariableState } from '../variables/state';
import ResponsePane from '../response/ResponsePane';
import { publicExample, queryRows, type RequestData } from './model';
import RequestFields, { sections, type Section } from './RequestFields';
import { useRequest } from './useRequest';
import { useCurlPaste } from '../exchange/useCurl';
import { exportCurl } from '../exchange/curl';
import './request.css';

type Props = {
  root: string;
  path: string;
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onEditEnvironment?: () => void;
  onMetadata?: (method: string, name: string, production: string | null) => void;
};
export default function RequestPane({
  root,
  path,
  active,
  onDirtyChange,
  onMetadata,
  onEditEnvironment,
}: Props) {
  const t = useTranslation(),
    id = useId();
  const [environment, selectEnvironment] = useSelectedEnvironment(root);
  const environmentState = useVariableState(root, '');
  const req = useRequest(root, path, environment || null);
  const urlHandle = useRef<{ getValue(): string } | null>(null),
    host = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<Section>('params');
  const [side, setSide] = useState(false),
    [extent, setExtent] = useState({ width: 0, height: 0 });
  const [split, setSplit] = useState(0.5);
  const [menu, setMenu] = useState(false),
    [example, setExample] = useState<string | null>(null);
  const sendMenu = useRef<HTMLDivElement>(null);
  const { base, draft, conflict } = req;
  const curl = useCurlPaste((doc) => {
    req.setSecret('');
    req.edit((current) => ({
      ...current,
      ...doc,
      name: current.name,
      pathParams: {},
      preRequest: [],
      extract: [],
      variables: [],
    }));
  });
  const metadata = (conflict ?? base)?.document;
  const production =
    environmentState.state?.environments.find((e) => e.name === environment && e.production)
      ?.name ?? null;
  const reportMetadata = useEffectEvent((method: string, name: string, warning: string | null) =>
    onMetadata?.(method, name, warning),
  );
  useEffect(() => {
    if (metadata) reportMetadata(metadata.method, metadata.name, production);
  }, [metadata, production]);
  const changed = useEffectEvent(onDirtyChange);
  useEffect(() => {
    changed(req.dirty);
  }, [req.dirty]);
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      !active ||
      (!e.ctrlKey && !e.metaKey) ||
      e.altKey ||
      e.shiftKey ||
      e.isComposing ||
      document.querySelector('dialog[open]')
    )
      return;
    if (e.key.toLowerCase() !== 's' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.key === 'Enter') void req.send();
    else if (req.dirty) void req.save();
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcut(e);
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) =>
      setExtent({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: PointerEvent) => {
      if (!sendMenu.current?.contains(e.target as Node)) setMenu(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', key);
    };
  }, [menu]);
  const axis = side ? extent.width : extent.height;
  const response = req.responses[0];
  const percent = split * 100 + '%';
  const grid = side
    ? { gridTemplateColumns: percent + ' var(--space-xs) minmax(0,1fr)' }
    : { gridTemplateRows: percent + ' var(--space-xs) minmax(0,1fr)' };
  const patch = (fields: Partial<RequestData>) => req.edit((doc) => ({ ...doc, ...fields }));
  return (
    <div
      className="api-request-pane"
      ref={host}
      style={response ? grid : undefined}
      data-side={side}
    >
      <section className="api-request-editor">
        {req.notice && <p role="alert">{req.notice}</p>}
        {conflict && (
          <div className="api-conflict" role="alert">
            <span>{t('api.request.conflict')}</span>
            <button onClick={req.useDisk}>{t('api.request.reload')}</button>
            <button disabled={req.saving} onClick={() => void req.save(true)}>
              {t('api.request.overwrite')}
            </button>
          </div>
        )}
        {!draft || !base ? (
          !req.notice && <p role="status">{t('api.request.loading')}</p>
        ) : (
          <>
            <div className="api-request-title">
              <span title={root + '/' + path}>
                {[
                  root.split(/[\\/]/).filter(Boolean).at(-1),
                  ...path.split('/').slice(0, -1),
                  draft.name,
                ].join(' › ')}
              </span>
              <small>{t('api.request.local')}</small>
              <EnvironmentSelector
                environments={environmentState.state?.environments ?? []}
                name={environment}
                select={selectEnvironment}
                edit={onEditEnvironment}
              />
              <button
                aria-label={t('common.save')}
                title={t('common.save')}
                disabled={!req.dirty || req.saving || !!conflict}
                onClick={() => void req.save()}
              >
                {t('common.save')}
              </button>
            </div>
            <div className="api-request-address">
              <input
                aria-label={t('api.request.method')}
                list={id + '-methods'}
                value={draft.method}
                onChange={(e) => patch({ method: e.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
              <datalist id={id + '-methods'}>
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </datalist>
              <div className="api-url-editor" data-testid="api-url" onPasteCapture={curl.paste}>
                <TemplateEditor
                  root={root}
                  path={path}
                  doc={draft}
                  base={base}
                  environment={environment || null}
                  singleLine
                  value={draft.url}
                  ariaLabel="URL"
                  placeholder="https://"
                  onReady={(h) => {
                    urlHandle.current = h;
                  }}
                  onChange={() => {
                    if (urlHandle.current) {
                      const url = urlHandle.current.getValue();
                      req.edit((doc) => ({ ...doc, url, params: queryRows(url, doc.params) }));
                    }
                  }}
                  onSave={() => void req.save()}
                />
              </div>
              <div className="api-send" ref={sendMenu}>
                {req.running ? (
                  <button onClick={() => void req.cancel()}>{t('common.cancel')}</button>
                ) : (
                  <button className="primary" onClick={() => void req.send()}>
                    {t('api.request.send')}
                  </button>
                )}
                <button
                  aria-label={t('api.request.sendOptions')}
                  aria-expanded={menu}
                  aria-haspopup="menu"
                  disabled={req.running}
                  onClick={() => setMenu((v) => !v)}
                >
                  <Icon name="chevron" size={14} />
                </button>
                {menu && (
                  <div className="api-send-menu" role="menu">
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        void Promise.resolve()
                          .then(() =>
                            navigator.clipboard.writeText(exportCurl(draft, base, req.secret)),
                          )
                          .catch(curl.fail);
                      }}
                    >
                      {t('api.copyCurl')}
                    </button>
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        void req.send(true);
                      }}
                    >
                      {t('api.request.sendToFile')}
                    </button>
                  </div>
                )}
              </div>
            </div>
            <nav className="api-section-tabs" role="tablist" aria-label={t('api.request.request')}>
              {sections.map((k) => (
                <button
                  role="tab"
                  aria-selected={section === k}
                  aria-controls={id + '-fields'}
                  id={id + '-' + k}
                  key={k}
                  onClick={() => setSection(k)}
                >
                  {t(`api.request.${k}`)}
                  {k === 'headers' && draft.headers?.length
                    ? ' (' + draft.headers.length + ')'
                    : ''}
                </button>
              ))}
            </nav>
            <div
              className="api-request-fields"
              role="tabpanel"
              id={id + '-fields'}
              aria-labelledby={id + '-' + section}
            >
              <RequestFields
                root={root}
                path={path}
                environment={environment || null}
                section={section}
                doc={draft}
                base={base}
                secret={req.secret}
                setSecret={req.setSecret}
                patch={patch}
                save={() => void req.save()}
              />
            </div>
          </>
        )}
      </section>
      {response && (
        <>
          <ResizeHandle
            value={axis * split}
            min={axis * 0.15}
            max={axis * 0.85}
            onChange={(value) => {
              if (axis) setSplit(value / axis);
            }}
            label={t('api.request.resize')}
            horizontal={!side}
            onReset={() => setSplit(0.5)}
          />
          <div className="api-response-slot">
            <button
              className="api-orientation"
              title={t(side ? 'api.request.below' : 'api.request.beside')}
              aria-label={t(side ? 'api.request.below' : 'api.request.beside')}
              onClick={() => setSide((v) => !v)}
            >
              <Icon name="grid" size={14} />
            </button>
            <ResponsePane
              response={response}
              previous={req.responses[1] ?? null}
              root={root}
              onSaveToFile={() => void req.send(true)}
              onExtract={(source, expression, name) => {
                req.edit((d) => ({
                  ...d,
                  extract: [...(d.extract ?? []), { source, expression, name, scope: 'runtime' }],
                }));
                setSection('variables');
              }}
              onSaveExample={
                response.sensitive
                  ? undefined
                  : () => {
                      const mime = contentType(response);
                      // Pre-fill small, complete JSON examples. Other formats may contain arbitrary credentials.
                      let body = '';
                      if (
                        /json/i.test(mime) &&
                        !response.truncated &&
                        response.size <= 256 * 1024
                      ) {
                        const text = responseText(responseBytes(response.bodyBase64), mime, '');
                        try {
                          JSON.parse(text);
                          body = publicExample(text, req.secret, [
                            ...(draft?.headers ?? []),
                            ...(base?.inheritedHeaders ?? []),
                          ]);
                        } catch {
                          /* Leave the review field empty for malformed JSON. */
                        }
                      }
                      setExample(body);
                    }
              }
            />
          </div>
        </>
      )}
      {curl.dialog}
      {example !== null && response && (
        <Dialog
          title={t('api.request.example')}
          description={t('api.request.exampleHint')}
          close={() => setExample(null)}
        >
          <label>
            {t('api.request.exampleBody')}
            <textarea value={example} onChange={(e) => setExample(e.target.value)} />
          </label>
          <div className="form-actions">
            <button onClick={() => setExample(null)}>{t('common.cancel')}</button>
            <button
              className="primary"
              onClick={() => {
                req.edit((d) => ({
                  ...d,
                  examples: [
                    ...(d.examples ?? []),
                    {
                      status: response.status,
                      body: publicExample(example, req.secret, [
                        ...(d.headers ?? []),
                        ...(base?.inheritedHeaders ?? []),
                      ]),
                    },
                  ],
                }));
                setExample(null);
              }}
            >
              {t('common.add')}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
