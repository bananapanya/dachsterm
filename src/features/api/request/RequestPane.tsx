import { measurementSeed, type MeasurementSeed } from '../load/measurementSeed';
import { checkLimit, sameCheck } from './checkRules';
import { requestDisplayName } from './draft';
import { useResponseExample } from './ExampleDialog';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { SourcePicker } from '../../../components/SourcePicker';
import { useRequestOrigin, type OriginAccess } from './useRequestOrigin';
import { effectiveOrigin } from './origin';
import { SendRequest } from './SendRequest';
import { readSetting, saveSetting } from '../../../lib/saveSetting';
import { Icon } from '../../../components/Icon';
import { ResizeHandle } from '../../../components/ResizeHandle';
import { useTranslation } from '../../../lib/i18n';
import { TemplateEditor } from '../variables/TemplateEditor';
import { MethodPicker, RequestContext } from './RequestControls';
import { useRequestShortcuts } from './useRequestShortcuts';
import { SaveRequestButton } from './SaveRequestButton';
import { useSelectedEnvironment, useVariableState } from '../variables/state';
import ResponsePane from '../response/ResponsePane';
import { privateField, queryRows, type CheckRule, type RequestData } from './model';
import RequestFields, { type Section } from './RequestFields';
import { RequestSections } from './RequestSections';
import { useRequest, type NewRequest } from './useRequest';
import { useCurlPaste } from '../exchange/useCurl';
import { exportCurl } from '../exchange/curl';
import './request.css';

type Props = OriginAccess & {
  tabKey?: string;
  onKeep?: () => void;
  create?: NewRequest;
  saveCopy?: (document: RequestData) => Promise<void>;
  root: string;
  path: string;
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onEditEnvironment?: () => void;
  onMeasure?: (seed: MeasurementSeed, document: RequestData) => void;
  onMetadata?: (method: string, name: string, production: string | null) => void;
};
export default function RequestPane({
  tabKey,
  create,
  profiles,
  live,
  vaultReady,
  root,
  path,
  active,
  onMeasure,
  ...actions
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
  const req = useRequest(root, path, environment || null, inherited, create, actions.saveCopy);
  const origin = useRequestOrigin(
    { profiles, live, vaultReady },
    req.draft?.settings?.origin ?? '',
    inherited,
    !!req.draft && !!environmentState.state && !environmentState.error && (!environment || !!env),
    (value) => req.edit((doc) => ({ ...doc, settings: { ...doc.settings, origin: value } })),
  );
  function save(...args: Parameters<typeof req.save>) {
    actions.onKeep?.();
    return req.save(...args);
  }
  const send = (file = false) => {
    actions.onKeep?.();
    return req.send(origin.source, origin.name, file);
  };
  const urlHandle = useRef<{ getValue(): string } | null>(null),
    host = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<Section>('params');
  const [revealCheck, setRevealCheck] = useState<CheckRule>();
  const [side, setSide] = useState(() => readSetting('dachsterm.api.responsePosition') === 'right'),
    [extent, setExtent] = useState({ width: 0, height: 0 });
  const [split, setSplit] = useState(0.5);
  const example = useResponseExample(req, () => setSection('docs'));
  const { base, draft, conflict } = req;
  const curl = useCurlPaste((doc) => {
    req.setSecret('');
    req.edit((current) => ({
      ...current,
      ...doc,
      name: current.name,
      soap: null,
      settings: { ...current.settings, ...doc.settings }, // the chosen origin and proxy stay
      pathParams: {},
      preRequest: [],
      extract: [],
      variables: [],
    }));
  });
  const displayedMethod = draft?.method;
  const displayedName =
    create && draft ? requestDisplayName(draft) : (conflict ?? base)?.document.name;
  const parentPath = [root.split(/[\\/]/).filter(Boolean).at(-1), ...path.split('/').slice(0, -1)]
    .filter(Boolean)
    .join(' › ');
  const production = env?.production ? env.name : null;
  const reportMetadata = useEffectEvent((method: string, name: string, warning: string | null) =>
    actions.onMetadata?.(method, name, warning),
  );
  useEffect(() => {
    if (displayedMethod && displayedName)
      reportMetadata(displayedMethod, displayedName, production);
  }, [displayedMethod, displayedName, production]);
  const changed = useEffectEvent(actions.onDirtyChange);
  useEffect(() => {
    changed(req.dirty);
  }, [req.dirty]);
  useRequestShortcuts(
    active,
    send,
    () => {
      if (req.dirty || create) void save();
    },
    () => void save(false, undefined, true),
  );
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
  const grid = response && {
    [side ? 'gridTemplateColumns' : 'gridTemplateRows']:
      split * 100 + '% var(--space-xs) minmax(0,1fr)',
  };
  const patch = (fields: Partial<RequestData>) => req.edit((doc) => ({ ...doc, ...fields }));
  const orientation = (
    <button
      className="api-orientation"
      title={t(side ? 'api.request.below' : 'api.request.beside')}
      aria-label={t(side ? 'api.request.below' : 'api.request.beside')}
      onClick={() => {
        saveSetting('dachsterm.api.responsePosition', side ? 'below' : 'right');
        setSide(!side);
      }}
    >
      <Icon name="grid" size={14} />
    </button>
  );
  return (
    <div className="api-request-shell">
      {draft && base && (
        <header className="api-request-chrome">
          <div className="api-request-title">
            <span className="api-request-path" title={path ? root + '/' + path : displayedName}>
              {parentPath && (
                <>
                  <span className="api-request-parents">{parentPath}</span>
                  <span aria-hidden="true">›</span>
                </>
              )}
              <strong>{displayedName}</strong>
            </span>
            <RequestContext
              origin={origin.routeLabel}
              showOrigin={() => setSection('settings')}
              active={active}
              environments={environmentState.state?.environments ?? []}
              name={environment}
              select={selectEnvironment}
              edit={actions.onEditEnvironment}
            />
            <SaveRequestButton
              tabKey={tabKey}
              draft={!!create}
              disabled={(!req.dirty && !create) || req.saving || !!conflict}
              choose={
                create || actions.saveCopy ? () => void save(false, undefined, true) : undefined
              }
              busy={req.saving}
              save={(folder) => void save(false, folder)}
            />
          </div>
          {environmentState.error && <p role="alert">{environmentState.error}</p>}
          <div className="api-request-address">
            <div className="api-address-input">
              <MethodPicker value={draft.method} change={(method) => patch({ method })} />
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
                  onSave={() => void save()}
                  onSubmit={() => void send()}
                />
              </div>
            </div>
            <SendRequest
              running={req.running}
              measure={
                onMeasure &&
                (() =>
                  onMeasure(
                    measurementSeed(draft, base.inheritedHeaders, {
                      inheritedAuth: base.inheritedAuth,
                      secret: req.secret,
                      root,
                      path,
                      environment,
                      historyOnly: !!create?.partialHistory,
                      remote: effectiveOrigin(draft.settings?.origin, inherited) !== 'local',
                      clientCertificates: environmentState.state?.clientCertificates,
                      verifyTls: environmentState.state?.collectionVerifyTls,
                    }),
                    draft,
                  ))
              }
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
        </header>
      )}
      <div className="api-request-pane" ref={host} style={grid} data-side={side}>
        <section className="api-request-editor" onChange={actions.onKeep}>
          {req.notice && <p role="alert">{req.notice}</p>}
          {conflict && (
            <div className="api-conflict" role="alert">
              <span>{t('api.request.conflict')}</span>
              <button onClick={req.useDisk}>{t('api.request.reload')}</button>
              <button disabled={req.saving} onClick={() => void save(true)}>
                {t('api.request.overwrite')}
              </button>
            </div>
          )}
          {!draft || !base ? (
            !req.notice && <p role="status">{t('api.request.loading')}</p>
          ) : (
            <>
              <RequestSections id={id} section={section} setSection={setSection} draft={draft} />
              <div
                className="api-request-fields"
                role="tabpanel"
                id={id + '-fields'}
                aria-labelledby={id + '-' + section}
              >
                {(section === 'settings' || origin.needsAttention || origin.missing) && (
                  <div className="api-origin">
                    <SourcePicker
                      source={origin.picker}
                      labels={{
                        legend: t('api.origin.connection'),
                        local: t('api.request.local'),
                        remote: t('api.origin.throughSsh'),
                      }}
                      profiles={profiles}
                      live={live}
                      disconnected={origin.needsAttention && origin.picker.link.status === 'none'}
                    />
                    {origin.missing && <span role="alert">{origin.label}</span>}
                  </div>
                )}
                <RequestFields
                  collectionVerifyTls={environmentState.state?.collectionVerifyTls ?? true}
                  refreshToken={(saveAs) => {
                    actions.onKeep?.();
                    void req.send(origin.source, origin.name, false, { saveAs });
                  }}
                  tokenExpiry={req.tokenExpiry(origin.source)}
                  canRefresh={!!origin.source && !req.running}
                  remote={origin.picker.mode === 'remote'}
                  root={root}
                  path={path}
                  environment={environment || null}
                  section={section}
                  responseStatus={response?.status}
                  revealCheck={revealCheck}
                  onCheckRevealed={() => setRevealCheck(undefined)}
                  responseHeaderNames={
                    section === 'checks' && response
                      ? [...new Set(response.headers.map((h) => h.name.toLowerCase()))]
                      : undefined
                  }
                  doc={draft}
                  base={base}
                  secret={req.secret}
                  setSecret={req.setSecret}
                  patch={patch}
                  save={() => void save()}
                />
              </div>
            </>
          )}
        </section>
        {response && (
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
        )}
        {response ? (
          <div className="api-response-slot">
            <ResponsePane
              layoutControl={orientation}
              preferChecks={section === 'checks'}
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
                const rule: CheckRule = {
                  label: '',
                  target,
                  selector,
                  op: safe ? 'eq' : 'exists',
                  expected: safe ? value : '',
                };
                req.edit((d) => {
                  const checks = d.checks ?? [];
                  return checks.length >= checkLimit(d.method) ||
                    checks.some((r) => sameCheck(r, rule))
                    ? d
                    : { ...d, checks: [...checks, rule] };
                });
                setRevealCheck(rule);
                setSection('checks');
              }}
              onExtract={(source, expression, name) => {
                req.edit((d) => ({
                  ...d,
                  extract: [...(d.extract ?? []), { source, expression, name, scope: 'runtime' }],
                }));
                setSection('variables');
              }}
              onSaveExample={response.sensitive ? undefined : () => example.capture(response)}
            />
          </div>
        ) : (
          <div className="api-response-empty">
            <strong>{t('api.response')}</strong>
            <span role="status">
              {t(req.running ? 'api.response.waiting' : 'api.response.beforeSend')}
            </span>
          </div>
        )}
      </div>
      {curl.dialog}
      {example.dialog}
    </div>
  );
}
