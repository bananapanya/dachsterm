import { ExampleDialog } from './ExampleDialog';
import { exampleFromResponse } from './credentials';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { SourcePicker } from '../../../components/SourcePicker';
import { useRequestOrigin, type OriginAccess } from './useRequestOrigin';
import { effectiveOrigin } from './origin';
import { SendRequest } from './SendRequest';
import { Icon } from '../../../components/Icon';
import { ResizeHandle } from '../../../components/ResizeHandle';
import { useTranslation } from '../../../lib/i18n';
import { TemplateEditor } from '../variables/TemplateEditor';
import { EnvironmentSelector } from '../variables/EnvironmentSelector';
import { useSelectedEnvironment, useVariableState } from '../variables/state';
import ResponsePane from '../response/ResponsePane';
import { privateField, publicExample, queryRows, type RequestData } from './model';
import RequestFields, { sections, type Section } from './RequestFields';
import { useRequest, type NewRequest } from './useRequest';
import { useCurlPaste } from '../exchange/useCurl';
import { exportCurl } from '../exchange/curl';
import './request.css';

type Props = OriginAccess & {
  create?: NewRequest;
  root: string;
  path: string;
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onEditEnvironment?: () => void;
  onMetadata?: (method: string, name: string, production: string | null) => void;
};
export default function RequestPane({
  create,
  profiles,
  live,
  vaultReady,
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
  const env = environmentState.state?.environments.find((entry) => entry.name === environment);
  const inherited = effectiveOrigin(
    undefined,
    env?.origin,
    environmentState.state?.collectionOrigin,
  );
  const req = useRequest(root, path, environment || null, inherited, create);
  const origin = useRequestOrigin(
    { profiles, live, vaultReady },
    req.draft?.settings?.origin ?? '',
    inherited,
    !!req.draft && !!environmentState.state && !environmentState.error && (!environment || !!env),
    (value) => req.edit((doc) => ({ ...doc, settings: { ...doc.settings, origin: value } })),
  );
  const send = (file = false) => req.send(origin.source, origin.name, file);
  const urlHandle = useRef<{ getValue(): string } | null>(null),
    host = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<Section>('params');
  const [side, setSide] = useState(false),
    [extent, setExtent] = useState({ width: 0, height: 0 });
  const [split, setSplit] = useState(0.5);
  const [example, setExample] = useState<string | null>(null);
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
  const production = env?.production ? env.name : null;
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
    if (e.key === 'Enter') void send();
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
                ]
                  .filter(Boolean)
                  .join(' › ')}
              </span>
              <button title={t('tools.sourcePicker.origin')} onClick={() => setSection('settings')}>
                {origin.label}
              </button>
              <EnvironmentSelector
                active={active}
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
            {(section === 'settings' || origin.needsAttention || origin.missing) && (
              <div className="api-origin">
                <SourcePicker
                  source={origin.picker}
                  profiles={profiles}
                  live={live}
                  disconnected={origin.needsAttention && origin.picker.link.status === 'none'}
                  inheritance={{
                    ...origin.inherit,
                    label: t('api.origin.inherit', { name: origin.inherit.label }),
                  }}
                />
                {origin.missing && <span role="alert">{origin.label}</span>}
              </div>
            )}
            {environmentState.error && <p role="alert">{environmentState.error}</p>}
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
              <SendRequest
                running={req.running}
                ready={!!origin.source}
                send={send}
                cancel={req.cancel}
                copy={() =>
                  void Promise.resolve()
                    .then(() =>
                      navigator.clipboard.writeText(
                        exportCurl(
                          draft,
                          base,
                          req.secret,
                          environmentState.state?.collectionVerifyTls,
                        ),
                      ),
                    )
                    .catch(curl.fail)
                }
              />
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
                  {k === 'body' && draft.soap ? t('api.soap.envelope') : t(`api.request.${k}`)}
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
                collectionVerifyTls={environmentState.state?.collectionVerifyTls ?? true}
                refreshToken={(saveAs) =>
                  void req.send(origin.source, origin.name, false, { saveAs })
                }
                tokenExpiry={req.tokenExpiry(origin.source)}
                canRefresh={!!origin.source && !req.running}
                remote={origin.picker.mode === 'remote'}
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
              onSaveToFile={() => void send(true)}
              onCheck={(target, selector, value) => {
                const safe =
                  value !== null &&
                  value.length <= 8192 &&
                  !response.sensitive &&
                  !privateField(selector);
                req.edit((d) => ({
                  ...d,
                  checks: [
                    ...(d.checks ?? []),
                    {
                      label: '',
                      target,
                      selector,
                      op: safe ? 'eq' : 'exists',
                      expected: safe ? value : '',
                    },
                  ],
                }));
                setSection('checks');
              }}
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
                      setExample(
                        exampleFromResponse(response, req.secret, [
                          ...(draft?.headers ?? []),
                          ...(base?.inheritedHeaders ?? []),
                        ]),
                      );
                    }
              }
            />
          </div>
        </>
      )}
      {curl.dialog}
      {example !== null && response && (
        <ExampleDialog
          value={example}
          change={setExample}
          close={() => setExample(null)}
          save={() => {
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
        />
      )}
    </div>
  );
}
