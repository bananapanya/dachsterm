import { Channel } from '@tauri-apps/api/core';
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { MeasurementRunViews } from './MeasurementRunViews';
import { measurementAcceptsBody, type MeasurementSeed } from './measurementSeed';
import { describePlan, measureGroups, type ServerRun, type ServerSample } from './serverRun';
import type { ApiRequestLocation } from '../collections/model';
import { MeasurementRequest, measurementAddress } from './MeasurementRequest';
import { MeasurementTabs, type MeasurementView } from './MeasurementTabs';
import { measurementFinished } from './HttpMeasurementHistory';
import { MeasurementSourcePicker } from './MeasurementSourcePicker';
import { useMeasurementSource } from './useMeasurementSource';
import './serverMeasurement.css';

const elapsedSince = (start: number) => performance.now() - start;
export default function ServerMeasurement({
  onBusyChange,
  initial,
  initialLocation,
  onEdit,
  root,
}: {
  onBusyChange?: (busy: boolean) => void;
  initial?: MeasurementSeed;
  initialLocation?: ApiRequestLocation;
  root?: string;
  onEdit?: (location: ApiRequestLocation) => void;
} = {}) {
  const t = useTranslation();
  const {
    selection,
    select,
    loading,
    error: sourceError,
  } = useMeasurementSource(initial, initialLocation);
  const seed = selection?.seed;
  const method = seed?.method ?? '';
  const body = seed?.body ?? '';
  const contentType = seed?.contentType;
  const acceptsBody = measurementAcceptsBody(method);
  const [choosing, setChoosing] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const ready = !choosing && !!seed?.url.trim() && seed.constraints.length === 0;
  const [count, setCount] = useState('12');
  const [slots, setSlots] = useState('2');
  const [compare, setCompare] = useState(false);
  const concurrency = Number(slots);
  const [interval, setIntervalSeconds] = useState('0');
  const valid = (value: string, max: number, min = 1, decimals = 0) => {
    const n = Number(value);
    return value !== '' && n >= min && n <= max && n === Number(n.toFixed(decimals));
  };
  const configured = valid(count, 600) && valid(slots, 32) && valid(interval, 60, 0, 3);
  const groups = measureGroups(Number(count), concurrency, compare);
  const [error, setError] = useState('');
  const [run, setRun] = useState<ServerRun | null>(null);
  const [view, setView] = useState<MeasurementView>('setup');
  const [archived, setArchived] = useState<ServerRun[]>([]);

  const prefix = useId();
  const active = useRef<string | null>(null);
  const busy = run?.phase === 'running' || run?.phase === 'stopping';

  function choose(location: ApiRequestLocation) {
    if (active.current) return;
    setChoosing(false);
    setError('');
    setRun(null);
    setArchived([]);
    setView('setup');
    void select(location);
  }
  const onDrop = useEffectEvent(choose);
  useEffect(() => {
    const el = panel.current;
    const drop = (e: Event) => onDrop((e as CustomEvent<ApiRequestLocation>).detail);
    el?.addEventListener('dachsterm-api-measure-drop', drop);
    return () => el?.removeEventListener('dachsterm-api-measure-drop', drop);
  }, []);

  const reportBusy = useEffectEvent(() => onBusyChange?.(busy));
  useEffect(() => {
    reportBusy();
  }, [busy]);

  useEffect(() => {
    panel.current?.scrollTo(0, 0);
  }, [view]);

  useEffect(
    () => () => {
      const id = active.current;
      active.current = null;
      if (id) {
        // The pane is closed, so cancellation errors have no UI to return to.
        void call('api_send_cancel', { id }).catch(() => {});
      }
    },
    [],
  );

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (active.current || !seed || !ready || !configured) return;
    const endpoint = seed.url.trim();
    if (!seed.source && !/^https?:\/\//i.test(endpoint)) {
      setError(t('api.measure.httpUrl'));
      return;
    }
    if (acceptsBody && new TextEncoder().encode(body).length > 16 * 1024) {
      setError(t('api.measure.bodyLimit'));
      return;
    }
    const id = crypto.randomUUID();
    const started = elapsedSince(0);
    const requestCount = Number(count);
    active.current = id;
    setError('');
    setArchived([]);
    setView('results');
    setRun({
      id,
      url: measurementAddress(endpoint),
      method,
      count: requestCount,
      concurrency,
      groups,
      phase: 'running',
      elapsedMs: 0,
      samples: [],
      started,
    });
    const onEvent = new Channel<ServerSample>();
    onEvent.onmessage = (sample) => {
      const elapsedMs = elapsedSince(started);
      setRun((current) =>
        current?.id === id
          ? {
              ...current,
              elapsedMs: Math.max(current.elapsedMs, elapsedMs),
              samples: [
                ...current.samples,
                { ...sample, completedMs: sample.completedMs ?? elapsedMs },
              ],
            }
          : current,
      );
    };
    try {
      const end = await call<'complete' | 'stopped' | 'deadline'>('api_server_measure', {
        id,
        options: {
          url: endpoint,
          method,
          source: seed.source,
          headers: seed.headers,
          ...(acceptsBody ? { body, contentType } : {}),
          count: requestCount,
          concurrency,
          compare,
          intervalMs: Math.round(Number(interval) * 1000),
        },
        onEvent,
      });
      if (active.current === id) {
        const elapsedMs = elapsedSince(started);
        setRun((current) =>
          current?.id === id
            ? {
                ...current,
                elapsedMs,
                phase:
                  end === 'deadline'
                    ? 'deadline'
                    : end === 'stopped' || current.phase === 'stopping'
                      ? 'stopped'
                      : 'complete',
              }
            : current,
        );
      }
    } catch (failure) {
      if (active.current === id) {
        setError(errorText(failure));
        const elapsedMs = elapsedSince(started);
        setRun((current) =>
          current?.id === id ? { ...current, elapsedMs, phase: 'failed' } : current,
        );
      }
    } finally {
      if (active.current === id) {
        active.current = null;
        window.dispatchEvent(new Event(measurementFinished));
      }
    }
  }

  async function stop() {
    const id = active.current;
    if (!id) return;
    setRun((current) => (current?.id === id ? { ...current, phase: 'stopping' } : current));
    try {
      await call('api_send_cancel', { id });
    } catch (failure) {
      if (active.current === id) {
        setError(errorText(failure));
        setRun((current) => (current?.id === id ? { ...current, phase: 'running' } : current));
      }
    }
  }

  return (
    <section
      className="api-server-measure"
      aria-label={t('api.measure.title')}
      data-testid="api-server-measure"
      ref={panel}
      data-api-measure-target={busy ? undefined : true}
    >
      <header>
        <h2>{t('api.measure.title')}</h2>
        {view === 'setup' && <p>{t('api.measure.description')}</p>}
      </header>
      <div className="api-measure-nav">
        <MeasurementTabs view={view} setView={setView} prefix={prefix} />
        {view === 'results' &&
          !archived.length &&
          run &&
          (busy ? (
            <button type="button" disabled={run.phase === 'stopping'} onClick={() => void stop()}>
              {t('api.measure.stop')}
            </button>
          ) : (
            <button
              type="submit"
              form={prefix + 'form'}
              className="primary"
              disabled={!ready || !configured}
            >
              {t('api.load.start')}
            </button>
          ))}
      </div>
      <div
        role="tabpanel"
        id={prefix + 'setup'}
        aria-labelledby={prefix + 'setup-tab'}
        hidden={view !== 'setup'}
      >
        <div className="api-measure-workspace">
          <div className="api-measure-source-column">
            {!seed || choosing ? (
              <>
                <MeasurementSourcePicker
                  root={root ?? initialLocation?.root}
                  disabled={busy}
                  onSelect={choose}
                />
                {seed && (
                  <button
                    className="api-measure-cancel-selection"
                    type="button"
                    onClick={() => setChoosing(false)}
                  >
                    {t('common.cancel')}
                  </button>
                )}
                {(sourceError || loading) && (
                  <p role="status">{sourceError || t('api.measure.reading')}</p>
                )}
              </>
            ) : (
              <>
                <div className="api-measure-selected-title">
                  <h3>{t('api.measure.selection')}</h3>
                  <button type="button" disabled={busy} onClick={() => setChoosing(true)}>
                    {t('api.measure.changeRequest')}
                  </button>
                </div>
                <MeasurementRequest
                  seed={seed}
                  location={selection?.location}
                  disabled={busy}
                  edit={
                    selection?.location && onEdit ? () => onEdit(selection.location!) : undefined
                  }
                />
              </>
            )}
          </div>
          <form id={prefix + 'form'} onSubmit={handleSubmit}>
            <fieldset className="api-measure-plan">
              <legend>{t('api.measure.plan')}</legend>
              <div className="api-measure-modes" role="group" aria-label={t('api.measure.plan')}>
                {([false, true] as const).map((mode) => (
                  <button
                    type="button"
                    key={String(mode)}
                    disabled={busy}
                    aria-pressed={compare === mode}
                    onClick={() => setCompare(mode)}
                  >
                    {t(mode ? 'api.measure.compare' : 'api.measure.fixed')}
                  </button>
                ))}
              </div>
              <div className="api-measure-settings">
                {[
                  { label: t('api.load.count'), max: 600, value: count, change: setCount },
                  { label: t('api.measure.concurrency'), max: 32, value: slots, change: setSlots },
                  {
                    label: t('api.measure.interval'),
                    min: 0,
                    decimals: 3,
                    max: 60,
                    value: interval,
                    change: setIntervalSeconds,
                  },
                ].map(({ label, max, min = 1, decimals = 0, value, change }) => (
                  <label key={label}>
                    <span>
                      {label}{' '}
                      <small aria-hidden="true">
                        {min}–{max}
                      </small>
                    </span>
                    <input
                      aria-label={label}
                      type="number"
                      min={min}
                      max={max}
                      step={10 ** -decimals}
                      required
                      value={value}
                      disabled={busy}
                      aria-invalid={!valid(value, max, min, decimals)}
                      onChange={(e) => change(e.target.value)}
                    />
                  </label>
                ))}
              </div>
              {configured && Number(count) > 1 && (
                <p className="api-measure-note">
                  {Number(interval) === 0
                    ? t('api.measure.noInterval')
                    : t('api.measure.paced', { seconds: Number(interval) })}
                </p>
              )}
              {configured && compare && groups.length === 1 && Number(count) > 1 && (
                <p className="api-measure-note">{t('api.measure.compareMin')}</p>
              )}
              <div className="api-measure-launch">
                <p>{configured ? describePlan(groups, t) : t('api.measure.validPlan')}</p>
                {busy ? (
                  <button
                    type="button"
                    disabled={run.phase === 'stopping'}
                    onClick={() => void stop()}
                  >
                    {t('api.measure.stop')}
                  </button>
                ) : (
                  <button type="submit" className="primary" disabled={!ready || !configured}>
                    {t('api.load.start')}
                  </button>
                )}
              </div>
            </fieldset>
            <p className="api-measure-note">{t('api.measure.batchHelp')}</p>
          </form>
        </div>
      </div>
      {error && (
        <p role="alert" className="api-measure-error">
          {error}
        </p>
      )}
      <MeasurementRunViews
        run={run}
        archived={archived}
        setArchived={setArchived}
        view={view}
        setView={setView}
        prefix={prefix}
      />
    </section>
  );
}
