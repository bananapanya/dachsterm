import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { Channel } from '@tauri-apps/api/core';
import { call, errorText, type Profile } from '../../../lib/ipc';
import { useTranslation } from '../../../lib/i18n';
import type { CollectionTree } from '../collections/model';
import { EnvironmentSelector } from '../variables/EnvironmentSelector';
import { useVariableState, useSelectedEnvironment } from '../variables/state';
import { Setup } from './Setup';
import { Dashboard } from './Dashboard';
import { Results } from './Results';
import {
  finished,
  initial,
  query,
  requestPaths,
  savedEvent,
  type Event as LoadEvent,
  type Point,
  type Snapshot,
  type Spec,
} from './model';
import './load.css';

const views = ['setup', 'live', 'history'] as const;
type Props = {
  root: string;
  name: string;
  active: boolean;
  profiles: Profile[];
  live: (id: string) => boolean;
  dirty: (value: boolean, running: boolean) => void;
};
export default function LoadPane({ root, name, active, profiles, live, dirty }: Props) {
  const viewId = useId();
  const t = useTranslation(),
    [base, setBase] = useState<Snapshot | null>(null),
    [doc, setDoc] = useState<Spec>(initial);
  const [mocks, setMocks] = useState<string[]>([]),
    [paths, setPaths] = useState<string[]>([]),
    [tab, setTab] = useState<'setup' | 'live' | 'history'>('setup');
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false),
    [id, setId] = useState<string | null>(null),
    [latest, setLatest] = useState<string | null>(null),
    [last, setLast] = useState<LoadEvent | null>(null),
    [points, setPoints] = useState<Point[]>([]),
    [adjust, setAdjust] = useState(1);
  const vars = useVariableState(root, '');
  const [env] = useSelectedEnvironment(root),
    [data, setData] = useState<{ name: string; rows: Record<string, string>[] } | null>(null);
  const activeRun = useRef<string | null>(null),
    alive = useRef(true);
  const unsaved = !!base && JSON.stringify(doc) !== JSON.stringify(base.document);
  const report = useEffectEvent(() => dirty(unsaved || !!id, !!id));
  useEffect(() => {
    report();
  }, [unsaved, id]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (activeRun.current)
        void call('api_load_control', { id: activeRun.current, action: 'abort' }).catch(() => {});
    };
  }, []);
  useEffect(() => {
    let valid = true;
    query<Snapshot>(root, 'read', { name }).then(
      (v) => {
        if (valid) {
          setBase(v);
          setDoc(v.document);
        }
      },
      (e) => valid && fail(errorText(e)),
    );
    return () => {
      valid = false;
    };
  }, [root, name]);
  useEffect(() => {
    if (!active) return;
    let valid = true;
    Promise.all([
      call<{ name: string; live: { measurable: boolean } | null }[]>('api_mock_list', { root }),
      call<CollectionTree>('api_tree', { root }),
    ]).then(
      ([items, tree]) => {
        if (valid) {
          setMocks(items.filter((m) => m.live?.measurable).map((m) => m.name));
          setPaths(requestPaths(tree.items));
        }
      },
      (e) => valid && fail(errorText(e)),
    );
    return () => {
      valid = false;
    };
  }, [root, active]);
  function accept(v: LoadEvent) {
    if (!alive.current) return;
    setLast(v);
    const point: Point = { ...v };
    delete (point as Partial<LoadEvent>).total;
    delete (point as Partial<LoadEvent>).requests;
    delete point.errorSamples;
    setPoints((old) => [...old.slice(-3599), point]);
    if (finished(v.phase)) {
      activeRun.current = null;
      setLatest(v.id);
      setId(null);
      setTab('history');
      if (v.message) fail(v.message);
    }
  }
  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      if (alive.current) fail(errorText(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function save() {
    const v = await query<Snapshot>(root, 'save', {
      name,
      document: doc,
      revision: base?.revision,
    });
    setBase(v);
    setDoc(v.document);
    window.dispatchEvent(new window.Event(savedEvent));
  }
  async function start() {
    if (unsaved) await save();
    const channel = new Channel<LoadEvent>();
    let done = false;
    channel.onmessage = (event) => {
      done = finished(event.phase);
      accept(event);
    };
    setPoints([]);
    setLast(null);
    setLatest(null);
    const id = await call<string>('api_load_start', {
      root,
      name,
      spec: { ...doc, environment: doc.environment ?? env, rows: data?.rows ?? [] },
      onEvent: channel,
    });
    if (!done) {
      if (alive.current) {
        setTab('live');
        activeRun.current = id;
        setId(id);
      } else await call('api_load_control', { id, action: 'abort' });
    }
  }
  function control(action: string, value?: number) {
    void act(() => call('api_load_control', { id, action, value }));
  }
  const canRun =
    !!base &&
    (!doc.dataFile || !!data) &&
    mocks.includes(doc.mock) &&
    doc.scenarios.length > 0 &&
    doc.stages.length > 0 &&
    doc.scenarios.every((s) => s.requests.length && s.weight > 0) &&
    doc.stages.every((s) => s.seconds > 0 && s.target > 0);
  return (
    <section
      className="api-load-pane api-load-workspace"
      data-testid="api-load-pane"
      data-samples={points.length}
    >
      <header className="api-load-heading">
        <div className="api-load-identity" title={t('api.load.scope')}>
          <Icon name="activity" size={18} />
          <div>
            <span>{t('api.load.mockScenario')}</span>
            <h2 title={name}>{name}</h2>
          </div>
        </div>
        <div className="api-load-actions">
          <button disabled={!unsaved || busy || !!id} onClick={() => void act(save)}>
            {t('common.save')}
          </button>
          <button
            className="primary"
            disabled={!canRun || busy || !!id}
            onClick={() => void act(start)}
          >
            <Icon name="play" size={14} />
            {t('api.load.start')}
          </button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      <div
        role="tablist"
        className="api-load-nav"
        aria-label={t('api.load.mockScenario')}
        onKeyDown={(event) => {
          const index = views.indexOf(tab);
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? views.length - 1
                : event.key === 'ArrowRight'
                  ? (index + 1) % views.length
                  : event.key === 'ArrowLeft'
                    ? (index + views.length - 1) % views.length
                    : -1;
          if (next < 0) return;
          event.preventDefault();
          setTab(views[next]);
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus();
        }}
      >
        {views.map((k) => (
          <button
            type="button"
            key={k}
            role="tab"
            id={viewId + k}
            aria-controls={viewId + 'panel'}
            tabIndex={tab === k ? 0 : -1}
            aria-selected={tab === k}
            onClick={() => setTab(k)}
          >
            {t(('api.load.' + k) as 'api.load.setup')}
          </button>
        ))}
      </div>
      <div
        className="api-load-body"
        id={viewId + 'panel'}
        role="tabpanel"
        aria-labelledby={viewId + tab}
      >
        {tab === 'setup' && base && (
          <fieldset className="api-load-settings" disabled={!!id || busy}>
            {vars.error && <p role="alert">{vars.error}</p>}
            <Setup
              environment={
                <EnvironmentSelector
                  active={active}
                  environments={vars.state?.environments ?? []}
                  name={doc.environment ?? env}
                  select={(environment) => setDoc({ ...doc, environment })}
                />
              }
              clearData={
                data || doc.dataFile
                  ? () => {
                      setData(null);
                      setDoc({ ...doc, dataFile: undefined });
                    }
                  : undefined
              }
              spec={doc}
              set={setDoc}
              mocks={mocks}
              paths={paths}
              profiles={profiles}
              live={live}
              data={
                data
                  ? data.name + ' (' + data.rows.length + ')'
                  : doc.dataFile
                    ? t('api.load.reselect', { name: doc.dataFile })
                    : ''
              }
              pickData={() =>
                void act(async () => {
                  const file = await call<typeof data>('api_runner_data');
                  if (file) {
                    setData(file);
                    setDoc({ ...doc, dataFile: file.name });
                  }
                })
              }
            />
          </fieldset>
        )}
        {tab === 'live' && (
          <>
            {id && (
              <div className="api-load-row">
                <button onClick={() => control(last?.phase === 'paused' ? 'resume' : 'pause')}>
                  {t(last?.phase === 'paused' ? 'api.load.resume' : 'api.load.pause')}
                </button>
                <label>
                  {t('api.load.target')}{' '}
                  <input
                    type="number"
                    min="1"
                    value={adjust}
                    onChange={(e) => setAdjust(Number(e.target.value))}
                  />
                </label>
                <button onClick={() => control('target', adjust)}>{t('api.load.adjust')}</button>
                <button onClick={() => control('stop')}>{t('api.load.stop')}</button>
                <button onClick={() => control('abort')}>{t('api.load.abort')}</button>
              </div>
            )}
            {!last && !id && !busy && (
              <div className="api-load-idle">
                <Icon name="activity" size={20} />
                <p>{t('api.load.awaitRun')}</p>
                <button onClick={() => setTab('setup')}>{t('api.load.setup')}</button>
              </div>
            )}
            {last && active && <Dashboard points={points} last={last} />}
          </>
        )}
        {tab === 'history' && (
          <Results
            root={root}
            name={name}
            latest={latest}
            restore={(snap) => {
              setDoc({ ...initial(), ...snap, format: 1 });
              setData(null);
              setTab('setup');
            }}
          />
        )}
      </div>
    </section>
  );
}
