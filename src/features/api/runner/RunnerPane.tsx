import { useEffect, useRef, useState } from 'react';
import { defaultChoice, Dialog } from '../../../components/Dialog';
import { SourcePicker } from '../../../components/SourcePicker';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { CollectionTree } from '../collections/model';
import { effectiveOrigin } from '../request/origin';
import { useRequestOrigin, type OriginAccess } from '../request/useRequestOrigin';
import { EnvironmentSelector } from '../variables/EnvironmentSelector';
import { useSelectedEnvironment, useVariableState } from '../variables/state';
import { reorder, requests, type Choice, type Dataset, type Failure } from './model';
import RunResults from './RunResults';
import { useRun } from './useRun';
import './runner.css';

export default function RunnerPane({
  root,
  path,
  sources,
  active,
}: {
  root: string;
  path: string;
  sources: OriginAccess;
  active: boolean;
}) {
  const t = useTranslation(),
    [items, setItems] = useState<Choice[]>([]),
    [error, setError] = useState('');
  const [tab, setTab] = useState<'config' | 'results'>('config'),
    [repeats, setRepeats] = useState(1),
    [delayMs, setDelay] = useState(0),
    [failure, setFailure] = useState<Failure>('continue'),
    [keepCookies, setKeepCookies] = useState(true),
    [data, setData] = useState<Dataset | null>(null),
    [confirm, setConfirm] = useState(false);
  const [environment, selectEnv] = useSelectedEnvironment(root),
    vars = useVariableState(root, path);
  const env = vars.state?.environments.find((e) => e.name === environment);
  const [override, setOverride] = useState('');
  const origin = useRequestOrigin(
    sources,
    override,
    effectiveOrigin(undefined, env?.origin, vars.state?.collectionOrigin),
    !!vars.state && !vars.error && (!environment || !!env),
    setOverride,
  );
  const batch = useRun(root),
    dragging = useRef<string | null>(null);
  useEffect(() => {
    let alive = true;
    void call<CollectionTree>('api_tree', { root }).then(
      (tree) => {
        if (alive) setItems(requests(tree.items, path));
      },
      (e) => {
        if (alive) setError(errorText(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [root, path]);
  const selected = items.filter((i) => i.selected),
    count = selected.length * repeats * (data?.rows.length || 1);
  const canRun =
    !!origin.source &&
    selected.length > 0 &&
    Number.isInteger(repeats) &&
    repeats > 0 &&
    Number.isInteger(delayMs) &&
    delayMs >= 0 &&
    delayMs <= 600000 &&
    count <= 20000 &&
    !batch.running;
  function run(approved: boolean) {
    if (!canRun || !origin.source) return;
    setConfirm(false);
    setTab('results');
    void batch.run(
      selected.map((i) => i.path),
      {
        environment,
        source: origin.source,
        repeats,
        delayMs,
        failure,
        keepCookies,
        productionConfirmed: approved,
        rows: data?.rows ?? [],
      },
    );
  }
  return (
    <section className="api-runner">
      <div className="api-run-bar">
        <button aria-pressed={tab === 'config'} onClick={() => setTab('config')}>
          {t('api.runner.config')}
        </button>
        <button aria-pressed={tab === 'results'} onClick={() => setTab('results')}>
          {t('api.runner.results')}
        </button>
        {batch.running && <button onClick={batch.stop}>{t('common.stop')}</button>}
      </div>
      {(error || vars.error || batch.error) && (
        <p role="alert">{error || vars.error || batch.error}</p>
      )}
      {tab === 'config' ? (
        <fieldset disabled={batch.running} className="api-run-config">
          <legend>{t('api.runner.requests')}</legend>
          {items.length === 0 && <p>{t('api.runner.empty')}</p>}
          {items.map((item, index) => (
            <div className="api-run-row" data-path={item.path} key={item.path}>
              <span
                className="api-run-drag"
                aria-hidden="true"
                title={t('api.runner.drag', { name: item.name })}
                onPointerDown={(e) => {
                  dragging.current = item.path;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerCancel={() => (dragging.current = null)}
                onPointerUp={(e) => {
                  const target = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.closest<HTMLElement>('[data-path]')?.dataset.path;
                  if (dragging.current && target) setItems((v) => reorder(v, item.path, target));
                  dragging.current = null;
                }}
              >
                ⠿
              </span>
              <label title={item.path}>
                <input
                  type="checkbox"
                  checked={item.selected}
                  onChange={() =>
                    setItems((v) =>
                      v.map((i) => (i.path === item.path ? { ...i, selected: !i.selected } : i)),
                    )
                  }
                />
                {item.name}
              </label>
              <button
                disabled={index === 0}
                aria-label={t('api.runner.up', { name: item.name })}
                onClick={() => setItems((v) => reorder(v, item.path, v[index - 1].path))}
              >
                ↑
              </button>
              <button
                disabled={index + 1 === items.length}
                aria-label={t('api.runner.down', { name: item.name })}
                onClick={() => setItems((v) => reorder(v, item.path, v[index + 1].path))}
              >
                ↓
              </button>
            </div>
          ))}
          <div className="api-run-bar">
            <label>
              {t('api.vars.environment')}{' '}
              <EnvironmentSelector
                active={active}
                name={environment}
                select={selectEnv}
                environments={vars.state?.environments ?? []}
              />
            </label>
          </div>
          <SourcePicker
            source={origin.picker}
            profiles={sources.profiles}
            live={sources.live}
            disconnected={origin.needsAttention && origin.picker.link.status === 'none'}
            inheritance={{
              ...origin.inherit,
              label: t('api.origin.inherit', { name: origin.inherit.label }),
            }}
          />
          {origin.missing && <p role="alert">{origin.label}</p>}
          <div className="api-run-bar">
            <label>
              {t('api.runner.repeats')}{' '}
              <input
                type="number"
                min="1"
                max="20000"
                value={repeats || ''}
                onChange={(e) => setRepeats(Number(e.target.value))}
              />
            </label>
            <label>
              {t('api.runner.delay')}{' '}
              <input
                type="number"
                min="0"
                max="600000"
                value={delayMs}
                onChange={(e) => setDelay(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="api-run-bar">
            <label>
              {t('api.runner.failure')}{' '}
              <select value={failure} onChange={(e) => setFailure(e.target.value as Failure)}>
                {(['continue', 'stopIteration', 'stop'] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(('api.runner.' + v) as 'api.runner.continue')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={keepCookies}
                onChange={(e) => setKeepCookies(e.target.checked)}
              />
              {t('api.request.cookies')}
            </label>
          </div>
          <div className="api-run-bar">
            <button
              onClick={() =>
                void call<Dataset | null>('api_runner_data').then(
                  (v) => {
                    if (v) setData(v);
                  },
                  (e) => setError(errorText(e)),
                )
              }
            >
              {t('api.runner.data')}
            </button>
            {data && (
              <>
                {t('api.runner.rows', { name: data.name, count: data.rows.length })}
                <button onClick={() => setData(null)}>{t('common.delete')}</button>
              </>
            )}
          </div>
          {count > 20000 && <p role="alert">{t('api.runner.limit')}</p>}
          <button
            disabled={!canRun}
            onClick={() => (env?.production ? setConfirm(true) : run(false))}
          >
            {t('api.runner.run')}
          </button>
        </fieldset>
      ) : (
        <>
          <label>
            {t('api.runner.recent')}{' '}
            <select
              disabled={batch.running}
              value={
                batch.result && batch.history.some((h) => h.id === batch.result?.id)
                  ? batch.result.id
                  : ''
              }
              onChange={(e) => void batch.open(e.target.value)}
            >
              <option value="">{t('api.runner.choose')}</option>
              {batch.history.map((h) => (
                <option key={h.id} value={h.id}>
                  {new Date(h.timestamp).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          {batch.result ? (
            <RunResults
              key={batch.result.id}
              root={root}
              running={batch.running}
              result={batch.result}
              details={batch.details}
            />
          ) : (
            <p>{t('api.runner.noResults')}</p>
          )}
        </>
      )}
      {confirm && (
        <Dialog
          title={t('api.runner.production', { name: environment })}
          size="small"
          close={() => setConfirm(false)}
        >
          <div className="form-actions">
            <button ref={defaultChoice} onClick={() => setConfirm(false)}>
              {t('common.cancel')}
            </button>
            <button disabled={!canRun} onClick={() => run(true)}>
              {t('api.runner.run')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
