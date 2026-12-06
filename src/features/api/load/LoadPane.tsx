import { useEffect, useEffectEvent, useRef, useState } from 'react';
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

type Props = {
  root: string;
  name: string;
  active: boolean;
  profiles: Profile[];
  live: (id: string) => boolean;
  dirty: (value: boolean) => void;
};
export default function LoadPane({ root, name, active, profiles, live, dirty }: Props) {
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
  const report = useEffectEvent(() => dirty(unsaved || !!id));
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
    setTab('live');
    setLatest(null);
    const id = await call<string>('api_load_start', {
      root,
      name,
      spec: { ...doc, environment: doc.environment ?? env, rows: data?.rows ?? [] },
      onEvent: channel,
    });
    if (!done) {
      if (alive.current) {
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
    doc.scenarios.every((s) => s.requests.length && s.weight > 0) &&
    doc.stages.every((s) => s.seconds > 0 && s.target > 0);
  return (
    <section className="api-load-pane" data-testid="api-load-pane" data-samples={points.length}>
      <header>
        <strong>{name}</strong>
        <span>{t('api.load.scope')}</span>
        <button disabled={!unsaved || busy || !!id} onClick={() => void act(save)}>
          {t('common.save')}
        </button>
        <button disabled={!canRun || busy || !!id} onClick={() => void act(start)}>
          {t('api.load.start')}
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <nav>
        {(['setup', 'live', 'history'] as const).map((k) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {t(('api.load.' + k) as 'api.load.setup')}
          </button>
        ))}
      </nav>
      {tab === 'setup' && base && (
        <fieldset disabled={!!id || busy}>
          <EnvironmentSelector
            active={active}
            environments={vars.state?.environments ?? []}
            name={doc.environment ?? env}
            select={(environment) => setDoc({ ...doc, environment })}
          />
          {vars.error && <p role="alert">{vars.error}</p>}
          <Setup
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
          {(data || doc.dataFile) && (
            <button
              onClick={() => {
                setData(null);
                setDoc({ ...doc, dataFile: undefined });
              }}
            >
              {t('api.load.clearData')}
            </button>
          )}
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
    </section>
  );
}
