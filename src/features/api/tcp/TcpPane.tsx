import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { TcpRequestHeader } from './TcpContext';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { useRequest } from '../request/useRequest';
import { RequestVariables } from '../variables/RequestVariables';
import { TcpComposer } from './TcpComposer';
import { TcpTraffic } from './TcpTraffic';
import { TcpCheckResults } from './TcpCheckResults';
import { TcpMockRules } from './TcpMockRules';
import { ChecksEditor } from '../request/ChecksEditor';
import { RowDrafts } from '../request/RowDrafts';
import { useRequestOrigin, type OriginAccess } from '../request/useRequestOrigin';
import { useSelectedEnvironment, useVariableState } from '../variables/state';
import { defaults, type Config, type Layout, type Mode } from './model';
import { useTcp } from './useTcp';
import { useTcpSaveShortcut } from './useTcpSaveShortcut';
import { TcpSettings } from './TcpSettings';
import { LayoutEditor } from './LayoutEditor';
import './tcp.css';

type Props = OriginAccess & {
  root: string;
  path: string;
  active: boolean;
  onDirtyChange(dirty: boolean): void;
};
export default function TcpPane(props: Props) {
  return (
    <RowDrafts key={JSON.stringify([props.root, props.path])}>
      <TcpContent {...props} />
    </RowDrafts>
  );
}
function TcpContent({ root, path, active, onDirtyChange, ...sources }: Props) {
  const t = useTranslation(),
    [env, chooseEnv] = useSelectedEnvironment(root);
  const { state: vars, error: varError } = useVariableState(root, '');
  const inherited =
    vars?.environments.find((e) => e.name === env)?.origin || vars?.collectionOrigin || 'local';
  const req = useRequest(root, path, env, inherited);
  const dirty = useEffectEvent(onDirtyChange);
  useEffect(() => {
    dirty(req.dirty);
  }, [req.dirty]);
  const c: Config = { ...defaults, ...req.draft?.tcp };
  function edit(v: Partial<Config>) {
    req.edit((d) => ({ ...d, tcp: { ...defaults, ...d.tcp, ...v } }));
  }
  const origin = useRequestOrigin(
    sources,
    req.draft?.settings?.origin ?? '',
    inherited,
    !!vars && !!req.draft,
    (id) => req.edit((d) => ({ ...d, settings: { ...d.settings, origin: id } })),
  );
  const socket = useTcp();
  const receivedSize = useMemo(() => {
    for (let i = socket.items.length - 1; i >= 0; i--) {
      const frame = socket.items[i];
      if (!frame.outgoing && frame.replyTo != null) return frame.masked ? undefined : frame.size;
    }
  }, [socket.items]);
  const [section, tab] = useState<'messages' | 'settings' | 'mock' | 'variables' | 'checks'>(
      'messages',
    ),
    [mode, setMode] = useState<Mode>('text');
  const [payloads, setPayloads] = useState({ text: '', hex: '' }),
    [form, setForm] = useState<Record<string, string>>({}),
    [template, setTemplate] = useState(''),
    [saveTemplateName, setTemplateName] = useState('');
  const [layouts, setLayouts] = useState<Layout[]>([]),
    [layoutEditor, setLayoutEditor] = useState(false),
    [refresh, setRefresh] = useState(0),
    [error, setError] = useState('');
  const [listener, setListener] = useState(false);
  const sendLayout = layouts.find((l) => l.name === c.sendLayout);
  useEffect(() => {
    let live = true;
    void call<Layout[]>('api_tcp_layouts', { root }).then(
      (list) => {
        if (live) setLayouts(list);
      },
      (e) => {
        if (live) setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [root, refresh]);
  useTcpSaveShortcut(active, req.save);
  const connect = (asListener: boolean) => {
    const source = asListener ? { kind: 'local' as const } : origin.source;
    if (!source) return;
    setListener(asListener);
    const config = {
      ...c,
      rules: (asListener ? c.rules : []).map((r) =>
        r.mode === 'layout' && typeof r.value === 'string'
          ? { ...r, value: JSON.parse(r.value) }
          : r,
      ),
    };
    void socket.open(root, path, env, config, source, asListener, {
      variables: req.draft?.variables,
      preRequest: req.draft?.preRequest,
      extract: req.draft?.extract,
    });
  };
  function act(f: () => void) {
    try {
      f();
      setError('');
    } catch {
      setError(t('api.tcp.invalidFields'));
    }
  }
  function pickTemplate(name: string) {
    const chosen = c.templates.find((x) => x.name === name);
    setTemplate(name);
    if (!chosen) return;
    setMode(chosen.mode);
    if (chosen.mode !== 'layout') {
      const key = chosen.mode;
      setPayloads((old) => ({ ...old, [key]: chosen.content }));
      return;
    }
    const values = JSON.parse(chosen.content) as Record<string, unknown>;
    setForm(
      Object.fromEntries(
        Object.entries(values).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]),
      ),
    );
  }
  const mockEndpoint = socket.live ? listener : section === 'mock';
  const composer = (
    <TcpComposer
      config={c}
      layout={sendLayout}
      mode={mode}
      setMode={(value) => {
        setMode(value);
        setTemplate('');
      }}
      content={mode === 'layout' ? '' : payloads[mode]}
      setContent={(value) => {
        setTemplate('');
        if (mode !== 'layout') setPayloads((old) => ({ ...old, [mode]: value }));
      }}
      form={form}
      setForm={(value) => {
        setForm(value);
        setTemplate('');
      }}
      template={template}
      pickTemplate={(name) => act(() => pickTemplate(name))}
      templateName={saveTemplateName}
      setTemplateName={setTemplateName}
      canSend={socket.status?.state === 'connected' && !listener}
      send={(value) => void socket.write(mode, value, req.draft?.checks)}
      saveTemplate={(name, value) => {
        edit({
          templates: [
            ...c.templates.filter((t) => t.name !== name),
            { name, mode, content: typeof value === 'string' ? value : JSON.stringify(value) },
          ],
        });
        setTemplate(name);
        setTemplateName('');
      }}
      active={active}
    />
  );
  return (
    <section className="tcp-pane">
      <TcpRequestHeader
        name={req.draft?.name ?? 'TCP'}
        mock={mockEndpoint}
        boundPort={listener && socket.live ? socket.status?.port : undefined}
        config={c}
        edit={edit}
        dirty={req.dirty}
        save={() => void req.save()}
        connect={() => act(() => connect(mockEndpoint))}
        disconnect={socket.close}
        status={
          listener && socket.status?.state === 'connected'
            ? t('api.tcp.listeningOn', { port: socket.status.port })
            : t(`api.tcp.${socket.status?.state ?? 'connecting'}`)
        }
        disabled={socket.live}
        origin={origin}
        env={env}
        environments={vars?.environments ?? []}
        chooseEnv={chooseEnv}
        profiles={sources.profiles}
        live={sources.live}
      />
      {(req.notice || error || socket.error || varError) && (
        <p role="alert">{[req.notice, error, socket.error, varError].filter(Boolean).join(' ')}</p>
      )}
      {req.conflict && (
        <div>
          <button onClick={req.useDisk}>{t('api.tcp.reload')}</button>
          <button onClick={() => void req.save(true)}>{t('api.tcp.overwrite')}</button>
        </div>
      )}
      <nav className="tcp-settings">
        {(['messages', 'variables', 'checks', 'settings', 'mock'] as const).map((k) => (
          <button aria-pressed={section === k} key={k} onClick={() => tab(k)}>
            {k === 'variables' || k === 'checks' ? t(`api.request.${k}`) : t(`api.tcp.${k}`)}
          </button>
        ))}
      </nav>
      <div className="tcp-work-area" data-section={section}>
        {section === 'messages' && composer}
        <TcpSettings
          active={section === 'settings'}
          disabled={socket.live}
          config={c}
          edit={edit}
          layouts={layouts}
          editLayouts={() => setLayoutEditor(true)}
        />
        {section === 'settings' && composer}
        {section === 'mock' && (
          <section className="tcp-mock-panel">
            <header className="tcp-panel-heading">
              <h3>{t('api.tcp.mock')}</h3>
            </header>
            <p>{t(c.tls ? 'api.tcp.mockTls' : 'api.tcp.loopback')}</p>
            <fieldset disabled={socket.live} className="tcp-mock-body">
              <TcpMockRules
                locked={socket.live}
                rules={c.rules}
                edit={(rules) => edit({ rules })}
              />
            </fieldset>
          </section>
        )}
        {section === 'checks' && req.draft && (
          <section className="tcp-check-panel">
            <ChecksEditor
              doc={req.draft}
              lastSize={receivedSize}
              selectors={layouts
                .find((layout) => layout.name === c.receiveLayout)
                ?.fields.map((field) => field.name)}
              change={(checks) =>
                req.edit((d) => ({
                  ...d,
                  checks: checks.length || req.base?.document.checks ? checks : undefined,
                }))
              }
            />
          </section>
        )}
        {section === 'checks' && req.draft && (
          <TcpCheckResults
            items={socket.items}
            configured={!!req.draft.checks?.length}
            compose={() => tab('messages')}
          />
        )}
        {section === 'variables' && req.draft && (
          <fieldset className="tcp-variable-panel" disabled={socket.live}>
            <RequestVariables
              doc={req.draft}
              original={req.base?.document}
              patch={(v) => req.edit((d) => ({ ...d, ...v }))}
            />
          </fieldset>
        )}
        {(section === 'messages' || section === 'mock') && (
          <TcpTraffic items={socket.items} onError={setError} />
        )}
      </div>
      {layoutEditor && (
        <LayoutEditor
          root={root}
          layouts={layouts}
          close={() => setLayoutEditor(false)}
          done={() => setRefresh((v) => v + 1)}
        />
      )}
    </section>
  );
}
