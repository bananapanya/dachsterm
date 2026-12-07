import { useEffect, useState } from 'react';
import { defaultChoice, Dialog } from '../../../components/Dialog';
import { SourcePicker } from '../../../components/SourcePicker';
import { useLocale, useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { ApiRequestLocation, CollectionTree } from '../collections/model';
import { effectiveOrigin } from '../request/origin';
import { useRequestOrigin, type OriginAccess } from '../request/useRequestOrigin';
import { EnvironmentSelector } from '../variables/EnvironmentSelector';
import { useSelectedEnvironment, useVariableState } from '../variables/state';
import { requests, type Choice, type Dataset, type Failure } from './model';
import RunResults from './RunResults';
import ServerMeasurement from '../load/ServerMeasurement';
import { useRun } from './useRun';
import { RunnerRequestList } from './RunnerRequestList';
import '../api.css';
import './runner.css';

export default function RunnerPane({
  root,
  path,
  sources,
  onEditRequest,
  active,
}: {
  root: string;
  path: string;
  sources: OriginAccess;
  onEditRequest?: (location: ApiRequestLocation) => void;
  active: boolean;
}) {
  const locale = useLocale();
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
  const [mode, setMode] = useState<'functional' | 'performance'>('functional');
  const [advanced, setAdvanced] = useState(false);
  const [openedPerformance, setOpenedPerformance] = useState(false);
  const [measuring, setMeasuring] = useState(false);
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
  const batch = useRun(root);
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
    void batch
      .run(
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
      )
      .then((success) => {
        if (success === false) setTab('config');
      });
  }
  return (
    <section className="api-runner">
      <header className="api-run-toolbar">
        <div className="api-run-modes" role="group" aria-label={t('api.runner.mode')}>
          <button
            type="button"
            aria-pressed={mode === 'functional'}
            disabled={measuring}
            onClick={() => setMode('functional')}
          >
            {t('api.runner.functional')}
          </button>
          <button
            type="button"
            aria-pressed={mode === 'performance'}
            disabled={batch.running}
            onClick={() => {
              setOpenedPerformance(true);
              setMode('performance');
            }}
          >
            {t('api.runner.performance')}
          </button>
        </div>
        {mode === 'functional' && (
          <div className="api-run-views" role="group" aria-label={t('api.runner.functional')}>
            {(['config', 'results'] as const).map((view) => (
              <button
                type="button"
                key={view}
                aria-pressed={tab === view}
                onClick={() => setTab(view)}
              >
                {t(view === 'config' ? 'api.runner.config' : 'api.runner.results')}
              </button>
            ))}
            {batch.running && <button onClick={batch.stop}>{t('common.stop')}</button>}
          </div>
        )}
      </header>
      {openedPerformance && (
        <div className="api-run-performance" hidden={mode !== 'performance'}>
          <ServerMeasurement root={root} onEdit={onEditRequest} onBusyChange={setMeasuring} />
        </div>
      )}
      <div hidden={mode !== 'functional'} className="api-run-functional">
        {(error || vars.error || batch.error) && (
          <p role="alert">{error || vars.error || batch.error}</p>
        )}
        {tab === 'config' ? (
          <fieldset disabled={batch.running} className="api-run-config">
            <legend className="sr-only">{t('api.runner.config')}</legend>
            <div className="api-run-columns">
              <RunnerRequestList
                items={items}
                selectedCount={selected.length}
                setItems={setItems}
              />
              <section className="api-run-settings" aria-label={t('api.runner.config')}>
                <header>
                  <h3>{t('api.runner.config')}</h3>
                  <p>{t('api.runner.sequential')}</p>
                </header>
                <label className="api-run-field">
                  {t('api.vars.environment')}
                  <EnvironmentSelector
                    active={active && mode === 'functional'}
                    name={environment}
                    select={selectEnv}
                    environments={vars.state?.environments ?? []}
                  />
                </label>
                <div className="api-run-numbers">
                  <label className="api-run-field">
                    {t('api.runner.repeats')}
                    <input
                      type="number"
                      min="1"
                      max="20000"
                      value={repeats || ''}
                      onChange={(e) => setRepeats(Number(e.target.value))}
                    />
                  </label>
                  <label className="api-run-field">
                    {t('api.runner.delay')}
                    <input
                      type="number"
                      min="0"
                      max="600000"
                      value={delayMs}
                      onChange={(e) => setDelay(Number(e.target.value))}
                    />
                  </label>
                </div>
                <div className="api-run-data">
                  <h4>{t('api.runner.dataFile')}</h4>
                  <button
                    type="button"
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
                    <div>
                      {t('api.runner.rows', { name: data.name, count: data.rows.length })}
                      <button type="button" onClick={() => setData(null)}>
                        {t('common.delete')}
                      </button>
                    </div>
                  )}
                </div>
                <details
                  className="api-run-advanced"
                  open={advanced || origin.needsAttention || origin.missing}
                  onToggle={(e) => setAdvanced(e.currentTarget.open)}
                >
                  <summary>{t('api.runner.advanced')}</summary>
                  <div>
                    <SourcePicker
                      source={origin.picker}
                      profiles={sources.profiles}
                      live={sources.live}
                      labels={{
                        legend: t('api.origin.connection'),
                        local: t('api.request.local'),
                        remote: t('api.origin.throughSsh'),
                      }}
                      disconnected={origin.needsAttention && origin.picker.link.status === 'none'}
                      inheritance={{
                        ...origin.inherit,
                        label: t('api.origin.inherit', { name: origin.inherit.label }),
                      }}
                    />
                    {origin.missing && <p role="alert">{origin.label}</p>}
                    <label className="api-run-field">
                      {t('api.runner.failure')}
                      <select
                        value={failure}
                        onChange={(e) => setFailure(e.target.value as Failure)}
                      >
                        {(['continue', 'stopIteration', 'stop'] as const).map((v) => (
                          <option key={v} value={v}>
                            {t(`api.runner.${v}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="api-run-cookie">
                      <input
                        type="checkbox"
                        checked={keepCookies}
                        onChange={(e) => setKeepCookies(e.target.checked)}
                      />
                      {t('api.request.cookies')}
                    </label>
                  </div>
                </details>
                {count > 20000 && <p role="alert">{t('api.runner.limit')}</p>}
                <div className="api-run-start">
                  <span>{t('api.runner.total', { count })}</span>
                  <button
                    className="primary"
                    disabled={!canRun}
                    onClick={() => (env?.production ? setConfirm(true) : run(false))}
                  >
                    {t('api.runner.run')}
                  </button>
                </div>
              </section>
            </div>
          </fieldset>
        ) : (
          <section className="api-run-report">
            <header className="api-run-report-top">
              <h2>{t('api.runner.results')}</h2>
              <label className="api-run-report-history">
                {t('api.runner.recent')}
                <select
                  disabled={batch.running || !batch.history.length}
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
                      {new Date(h.timestamp).toLocaleString(locale)}
                    </option>
                  ))}
                </select>
              </label>
            </header>
            {batch.result ? (
              <RunResults
                key={batch.result.id}
                root={root}
                running={batch.running}
                result={batch.result}
                details={batch.details}
                items={items}
              />
            ) : (
              <p className="api-run-report-empty">{t('api.runner.noResults')}</p>
            )}
          </section>
        )}
      </div>
      {confirm && (
        <Dialog
          portal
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
