import { useEffect, useEffectEvent, useState } from 'react';
import { SourcePicker } from '../../../components/SourcePicker';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { useRequest } from '../request/useRequest';
import { RequestVariables } from '../variables/RequestVariables';
import { TrafficEntry } from './TrafficEntry';
import { ChecksEditor } from '../request/ChecksEditor';
import { useRequestOrigin, type OriginAccess } from '../request/useRequestOrigin';
import { useSelectedEnvironment, useVariableState } from '../variables/state';
import { defaults, exportMessages, type Config, type Layout, type Mode } from './model';
import { useTcp } from './useTcp';
import { MockRules, TcpSettings } from './TcpSettings';
import { LayoutEditor } from './LayoutEditor';
import './tcp.css';

type Props = OriginAccess & {
  root: string;
  path: string;
  active: boolean;
  onDirtyChange(dirty: boolean): void;
};
export default function TcpPane({ root, path, active, onDirtyChange, ...sources }: Props) {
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
  const [section, tab] = useState<'messages' | 'settings' | 'mock' | 'checks'>('messages'),
    [mode, setMode] = useState<Mode>('text'),
    [view, setView] = useState<Mode>('text');
  const [content, setContent] = useState(''),
    [form, setForm] = useState<Record<string, string>>({}),
    [template, setTemplate] = useState(''),
    [saveTemplateName, setTemplateName] = useState('');
  const [layouts, setLayouts] = useState<Layout[]>([]),
    [layoutEditor, setLayoutEditor] = useState(false),
    [refresh, setRefresh] = useState(0),
    [error, setError] = useState('');
  const [listener, setListener] = useState(false);
  const [page, setPage] = useState(0);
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
  const keySave = useEffectEvent((e: KeyboardEvent) => {
    if (
      active &&
      !e.isComposing &&
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === 's' &&
      !document.querySelector('dialog[open]')
    ) {
      e.preventDefault();
      void req.save();
    }
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => keySave(e);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const connect = (asListener: boolean) => {
    if (!origin.source) return;
    setListener(asListener);
    setPage(0);
    const config = {
      ...c,
      rules: c.rules.map((r) =>
        r.mode === 'layout' && typeof r.value === 'string'
          ? { ...r, value: JSON.parse(r.value) }
          : r,
      ),
    };
    void socket.open(
      root,
      path,
      env,
      config,
      asListener ? { kind: 'local' } : origin.source,
      asListener,
      {
        variables: req.draft?.variables,
        preRequest: req.draft?.preRequest,
        extract: req.draft?.extract,
      },
    );
  };
  function act(f: () => void) {
    try {
      f();
      setError('');
    } catch {
      setError(t('api.tcp.invalidFields'));
    }
  }
  function message() {
    if (mode !== 'layout') return content;
    if (!sendLayout) throw Error();
    return Object.fromEntries(
      sendLayout.fields.map((f) => [
        f.name,
        f.kind === 'group' ? JSON.parse(form[f.name] ?? '[]') : (form[f.name] ?? f.default),
      ]),
    );
  }
  function pickTemplate(name: string) {
    const chosen = c.templates.find((x) => x.name === name);
    setTemplate(name);
    if (!chosen) return;
    setMode(chosen.mode);
    if (chosen.mode !== 'layout') {
      setContent(chosen.content);
      return;
    }
    const values = JSON.parse(chosen.content) as Record<string, unknown>;
    setForm(
      Object.fromEntries(
        Object.entries(values).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]),
      ),
    );
  }
  async function exportLog(format: 'text' | 'hex' | 'csv') {
    try {
      await call('api_tcp_export', { format, text: exportMessages(socket.items, format) });
    } catch (e) {
      setError(errorText(e));
    }
  }
  const end = Math.max(0, socket.items.length - page * 100),
    rows = socket.items.slice(Math.max(0, end - 100), end);
  return (
    <section className="tcp-pane">
      <header className="tcp-settings">
        <strong>{req.draft?.name ?? 'TCP'}</strong>
        <label>
          {t('api.tcp.host')}
          <input
            disabled={socket.live}
            value={c.host}
            onChange={(e) => edit({ host: e.target.value })}
          />
        </label>
        <label>
          {t('api.tcp.port')}
          <input
            disabled={socket.live}
            type="number"
            min={0}
            max={65535}
            value={c.port}
            onChange={(e) => edit({ port: e.target.valueAsNumber })}
          />
        </label>
        <button disabled={!req.dirty} onClick={() => void req.save()}>
          {t('common.save')}
        </button>
        {socket.live ? (
          <button onClick={socket.close}>{t('api.tcp.disconnect')}</button>
        ) : (
          <button disabled={!origin.source || !c.port} onClick={() => act(() => connect(false))}>
            {t('api.tcp.connect')}
          </button>
        )}
        {socket.live && (
          <output>
            {t(`api.tcp.${socket.status?.state ?? 'connecting'}`)}{' '}
            {listener && socket.status?.port ? '127.0.0.1:' + socket.status.port : ''}
          </output>
        )}
      </header>
      <fieldset disabled={socket.live}>
        <SourcePicker
          source={origin.picker}
          profiles={sources.profiles}
          live={sources.live}
          inheritance={origin.inherit}
        />
        <label>
          {t('api.tcp.environment')}
          <select value={env} onChange={(e) => chooseEnv(e.target.value)}>
            <option value="">{t('api.tcp.none')}</option>
            {vars?.environments.map((e) => (
              <option key={e.name}>{e.name}</option>
            ))}
          </select>
        </label>
      </fieldset>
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
        {(['messages', 'settings', 'mock', 'checks'] as const).map((k) => (
          <button aria-pressed={section === k} key={k} onClick={() => tab(k)}>
            {k === 'checks' ? t('api.request.checks') : t(`api.tcp.${k}`)}
          </button>
        ))}
      </nav>
      {section === 'checks' && req.draft && (
        <div>
          <ChecksEditor doc={req.draft} change={(checks) => req.edit((d) => ({ ...d, checks }))} />
          <fieldset disabled={socket.live}>
            <RequestVariables doc={req.draft} patch={(v) => req.edit((d) => ({ ...d, ...v }))} />
          </fieldset>
        </div>
      )}
      {section === 'settings' && (
        <fieldset disabled={socket.live}>
          <TcpSettings config={c} edit={edit} layouts={layouts} />
          <button onClick={() => setLayoutEditor(true)}>{t('api.tcp.layouts')}</button>
        </fieldset>
      )}
      {section === 'mock' && (
        <fieldset disabled={socket.live}>
          <p>{t('api.tcp.loopback')}</p>
          <MockRules rules={c.rules} edit={(rules) => edit({ rules })} />
          <button disabled={c.tls} onClick={() => act(() => connect(true))}>
            {t('api.tcp.listen')}
          </button>
        </fieldset>
      )}
      {section === 'messages' && (
        <>
          <div className="tcp-settings">
            <label>
              {t('api.tcp.view')}
              <select value={view} onChange={(e) => setView(e.target.value as Mode)}>
                {(['text', 'hex', 'layout'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`api.tcp.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            {socket.items.length > 0 && (
              <>
                <label>
                  {t('api.tcp.export')}
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const v = e.target.value as 'text' | 'hex' | 'csv';
                      e.target.value = '';
                      void exportLog(v);
                    }}
                  >
                    <option value="" disabled>
                      {t('api.tcp.format')}
                    </option>
                    <option value="text">TXT</option>
                    <option value="hex">HEX</option>
                    <option value="csv">CSV</option>
                  </select>
                </label>
                <button disabled={end <= 100} onClick={() => setPage((p) => p + 1)}>
                  {t('api.tcp.older')}
                </button>
                <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  {t('api.tcp.newer')}
                </button>
              </>
            )}
          </div>
          <ol className="tcp-log" aria-label={t('api.tcp.messages')}>
            {rows.map((e) => (
              <TrafficEntry key={e.seq} entry={e} view={view} />
            ))}
          </ol>
          <div className="tcp-settings">
            <label>
              {t('api.tcp.sendMode')}
              <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                {(['text', 'hex', 'layout'] as const).map((k) => (
                  <option key={k} value={k} disabled={k === 'layout' && !sendLayout}>
                    {t(`api.tcp.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('api.tcp.templates')}
              <select value={template} onChange={(e) => act(() => pickTemplate(e.target.value))}>
                <option value="">{t('api.tcp.none')}</option>
                {c.templates.map((v) => (
                  <option key={v.name}>{v.name}</option>
                ))}
              </select>
            </label>
          </div>
          {mode === 'layout' ? (
            <div className="tcp-settings">
              {sendLayout?.fields
                .filter((f) => f.kind !== 'total')
                .map((f) => (
                  <label key={f.name}>
                    {f.name} ({f.kind === 'group' ? 'JSON' : f.width + 'B'})
                    <input
                      title={f.description}
                      value={form[f.name] ?? f.default}
                      onChange={(e) => setForm((v) => ({ ...v, [f.name]: e.target.value }))}
                    />
                  </label>
                ))}
            </div>
          ) : (
            <textarea
              aria-label={t('api.tcp.message')}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          )}
          <div className="tcp-settings">
            <button
              disabled={socket.status?.state !== 'connected' || listener}
              onClick={() => act(() => void socket.write(mode, message(), req.draft?.checks))}
            >
              {t('api.tcp.send')}
            </button>
            <details>
              <summary>{t('api.tcp.saveTemplate')}</summary>
              <input
                aria-label={t('common.name')}
                value={saveTemplateName}
                onChange={(e) => setTemplateName(e.target.value)}
              />
              <button
                disabled={!saveTemplateName.trim()}
                onClick={() =>
                  act(() => {
                    const v = message(),
                      name = saveTemplateName.trim();
                    edit({
                      templates: [
                        ...c.templates.filter((t) => t.name !== name),
                        { name, mode, content: typeof v === 'string' ? v : JSON.stringify(v) },
                      ],
                    });
                    setTemplate(name);
                    setTemplateName('');
                  })
                }
              >
                {t('common.save')}
              </button>
            </details>
          </div>
        </>
      )}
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
