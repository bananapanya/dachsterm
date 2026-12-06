import { useEffect, useEffectEvent, useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { call, errorText } from '../../../lib/ipc';
import { useTranslation } from '../../../lib/i18n';
import type { OriginAccess } from '../request/useRequestOrigin';
import type { RequestData } from '../request/model';
import { useSelectedEnvironment } from '../variables/state';
import {
  mockChanged,
  newRoute,
  type MockEvent,
  type MockSnapshot,
  type Spec,
  type Traffic,
} from './model';
import { remember, remembered } from './restore';
import { RouteEditor } from './RouteEditor';
import './mock.css';

type Props = {
  root: string;
  name: string;
  active: boolean;
  sources: OriginAccess;
  onDirty: (v: boolean) => void;
  onStatus: (value: string) => void;
  makeRequest: (doc: RequestData) => void;
};
export default function MockPane({
  root,
  name,
  active,
  sources,
  onDirty,
  onStatus,
  makeRequest,
}: Props) {
  const t = useTranslation();
  const [base, setBase] = useState<MockSnapshot | null>(null),
    [doc, setDoc] = useState<Spec | null>(null);
  const [traffic, setTraffic] = useState<Traffic | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'rules' | 'log' | 'settings'>('rules'),
    [confirm, setConfirm] = useState(false);
  const [remote, setRemote] = useState(''),
    [remotePort, setRemotePort] = useState(0);
  const [environment] = useSelectedEnvironment(root);
  const [detail, setDetail] = useState<MockEvent | null>(null);
  const [auto, setAuto] = useState(() => remembered(root, name));
  const [invalid, setInvalid] = useState(false);
  const dirty = invalid || (!!base && JSON.stringify(base.document) !== JSON.stringify(doc));
  const report = useEffectEvent(() => {
    onDirty(dirty);
    onStatus(traffic ? 'Mock :' + traffic.port + ' · ' + traffic.count : 'Mock');
  });
  useEffect(() => {
    report();
  }, [dirty, traffic]);
  useEffect(() => {
    let alive = true;
    call<MockSnapshot>('api_mock_read', { root, name }).then(
      (v) => {
        if (alive) {
          setBase(v);
          setDoc(v.document);
        }
      },
      (e) => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [root, name]);
  useEffect(() => {
    if (!active) return;
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const v = await call<Traffic | null>('api_mock_status', { root, name });
        if (alive) setTraffic(v);
      } catch (e) {
        if (alive) setError(errorText(e));
      } finally {
        if (alive) timer = setTimeout(poll, 1000);
      }
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [root, name, active]);
  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!doc || !base || invalid) return;
    const next = await call<MockSnapshot>('api_mock_save', {
      root,
      name,
      document: doc,
      revision: base.revision,
    });
    setDoc(next.document);
    setBase(next);
    return next;
  }
  async function start() {
    if (!doc || invalid) return;
    const snapshot = dirty ? await save() : base;
    if (!snapshot) return;
    const options = {
      revision: snapshot.revision,
      allowLan: !['127.0.0.1', '::1'].includes(doc.bind),
      allowUpstream: !!doc.upstream,
      environment,
    };
    await call('api_mock_start', {
      root,
      name,
      options: {
        ...options,
        profileId: remote || null,
        remotePort,
      },
    });
    remember(root, name, auto && !remote ? { root, name, ...options } : undefined);
    setTraffic(await call<Traffic>('api_mock_status', { root, name }));
    window.dispatchEvent(new Event(mockChanged));
  }
  function toggle() {
    if (!doc || busy || invalid) return;
    if (traffic)
      void act(async () => {
        await call('api_mock_stop', { root, name });
        setTraffic(null);
        remember(root, name);
        window.dispatchEvent(new Event(mockChanged));
      });
    else if (!['127.0.0.1', '::1'].includes(doc.bind) || doc.upstream) setConfirm(true);
    else void act(start);
  }
  const toggleEvent = useEffectEvent(() => {
    if (active) toggle();
  });
  useEffect(() => {
    const fn = () => toggleEvent();
    window.addEventListener('dachsterm.api.toggleMock', fn);
    return () => window.removeEventListener('dachsterm.api.toggleMock', fn);
  }, []);
  const patch = (fields: Partial<Spec>) =>
    setDoc((current) => current && { ...current, ...fields });
  return (
    <section className="api-mock-pane">
      <header>
        <strong>{name}</strong>
        <span>
          {traffic
            ? ':' + traffic.port + ' · ' + t('api.mock.ready', { count: traffic.count })
            : t('api.mock.stopped')}
          {traffic?.remotePort ? ' · SSH :' + traffic.remotePort : ''}
        </span>
        <button disabled={!doc || busy || invalid} onClick={toggle}>
          {t(traffic ? 'api.mock.stop' : 'api.mock.start')}
        </button>
        <button disabled={!dirty || busy || !!traffic || invalid} onClick={() => void act(save)}>
          {t('common.save')}
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <nav>
        {(['rules', 'log', 'settings'] as const).map((v) => (
          <button key={v} aria-pressed={v === tab} onClick={() => setTab(v)}>
            {t(
              v === 'rules'
                ? 'api.mock.rules'
                : v === 'log'
                  ? 'api.mock.log'
                  : 'api.request.settings',
            )}
          </button>
        ))}
      </nav>
      {tab === 'rules' && doc && (
        <RouteEditor
          routes={doc.routes}
          change={(routes) => patch({ routes })}
          disabled={busy || !!traffic}
          invalid={setInvalid}
        />
      )}
      {tab === 'settings' && doc && (
        <fieldset disabled={busy || !!traffic}>
          <label>
            <input
              type="checkbox"
              checked={auto && !remote}
              disabled={!!remote}
              onChange={(e) => {
                setAuto(e.target.checked);
                if (!e.target.checked) remember(root, name);
              }}
            />
            {t('api.mock.autoStart')}
          </label>
          <label>
            HTTP / HTTPS
            <select
              value={doc.protocol}
              onChange={(e) => patch({ protocol: e.target.value as Spec['protocol'] })}
            >
              <option value="http">HTTP</option>
              <option value="https">HTTPS</option>
            </select>
          </label>
          <label>
            {t('api.mock.bind')}
            <input value={doc.bind} onChange={(e) => patch({ bind: e.target.value })} />
          </label>
          <label>
            {t('api.mock.port')}
            <input
              type="number"
              min="0"
              max="65535"
              value={doc.port}
              onChange={(e) => patch({ port: Number(e.target.value) })}
            />
          </label>
          {doc.protocol === 'https' && (
            <>
              <label>
                {t('api.mock.tlsCert')}
                <input
                  value={doc.certificate ?? ''}
                  onChange={(e) => patch({ certificate: e.target.value })}
                />
              </label>
              <label>
                {t('api.mock.tlsKey')}
                <input
                  value={doc.privateKey ?? ''}
                  onChange={(e) => patch({ privateKey: e.target.value })}
                />
              </label>
            </>
          )}
          <label>
            {t('api.mock.upstream')}
            <input
              value={doc.upstream ?? ''}
              onChange={(e) => patch({ upstream: e.target.value })}
            />
          </label>
          <label>
            {t('api.mock.remote')}
            <select value={remote} onChange={(e) => setRemote(e.target.value)}>
              <option value="">{t('api.mock.localOnly')}</option>
              {sources.profiles
                .filter((p) => p.protocol === 'ssh' && sources.live(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          {remote && (
            <>
              <label>
                {t('api.mock.remotePort')}
                <input
                  type="number"
                  value={remotePort}
                  onChange={(e) => setRemotePort(Number(e.target.value))}
                />
              </label>
              <p>{t('api.mock.gateway')}</p>
            </>
          )}
        </fieldset>
      )}
      {tab === 'log' && (
        <div>
          {!traffic?.log.length && <p>{t('api.mock.empty')}</p>}
          {traffic?.log.map((e, i) => (
            <button key={i} onClick={() => setDetail(e)}>
              {e.time} · {e.method} {e.path} · {e.status} · {e.elapsedMs} ms {e.upstream ? '↗' : ''}
            </button>
          ))}
        </div>
      )}
      {confirm && doc && (
        <Dialog size="small" title={t('api.mock.start')} close={() => setConfirm(false)}>
          {!['127.0.0.1', '::1'].includes(doc.bind) && <p>{t('api.mock.lan')}</p>}
          {doc.upstream && <p>{t('api.mock.confirmUpstream', { url: doc.upstream })}</p>}
          <div className="form-actions">
            <button onClick={() => setConfirm(false)}>{t('common.cancel')}</button>
            <button
              onClick={() => {
                setConfirm(false);
                void act(start);
              }}
            >
              {t('api.mock.start')}
            </button>
          </div>
        </Dialog>
      )}
      {detail && doc && (
        <Dialog title={detail.method + ' ' + detail.path} close={() => setDetail(null)}>
          <pre>{JSON.stringify(detail, null, 2)}</pre>
          <div className="form-actions">
            <button
              onClick={() => {
                const route = newRoute(detail.method, detail.path);
                route.rules[0].responses = [{ status: detail.status, body: detail.responseBody }];
                patch({ routes: [route, ...doc.routes] });
                setDetail(null);
                setTab('rules');
              }}
            >
              {t('api.mock.ruleFromLog')}
            </button>
            <button
              onClick={() => {
                makeRequest({
                  name: detail.path,
                  method: detail.method,
                  url: doc.protocol + '://127.0.0.1:' + (traffic?.port ?? doc.port) + detail.path,
                  body: { type: 'text', text: detail.requestBody },
                  settings: { origin: 'local' },
                });
                setDetail(null);
              }}
            >
              {t('api.mock.draftFromLog')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
