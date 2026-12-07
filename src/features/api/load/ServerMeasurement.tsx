import { Channel } from '@tauri-apps/api/core';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { ServerMeasurementResults } from './ServerMeasurementResults';
import { measurementAcceptsBody, type MeasurementSeed } from './measurementSeed';
import { measureGroups, type ServerRun, type ServerSample } from './serverRun';
import type { ApiRequestLocation } from '../collections/model';
import { MeasurementRequest, measurementAddress } from './MeasurementRequest';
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
  const [compare, setCompare] = useState(true);
  const concurrency = Number(slots);
  const [interval, setIntervalSeconds] = useState('1');
  const valid = (value: string, max: number) =>
    value !== '' && Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= max;
  const configured = valid(count, 60) && valid(slots, 8) && valid(interval, 10);
  const groups = measureGroups(Number(count), concurrency, compare);
  const [error, setError] = useState('');
  const [run, setRun] = useState<ServerRun | null>(null);
  const active = useRef<string | null>(null);
  const busy = run?.phase === 'running' || run?.phase === 'stopping';

  function choose(location: ApiRequestLocation) {
    if (active.current) return;
    setChoosing(false);
    setError('');
    setRun(null);
    void select(location);
  }
  const onDrop = useEffectEvent(choose);
  useEffect(() => {
    const el = panel.current;
    const drop = (e: Event) => onDrop((e as CustomEvent<ApiRequestLocation>).detail);
    el?.addEventListener('dachsterm-api-measure-drop', drop);
    return () => el?.removeEventListener('dachsterm-api-measure-drop', drop);
  }, []);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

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
              samples: [...current.samples, { ...sample, completedMs: elapsedMs }],
            }
          : current,
      );
    };
    try {
      await call('api_server_measure', {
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
          intervalMs: Number(interval) * 1000,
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
                phase: current.phase === 'stopping' ? 'stopped' : 'complete',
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
      if (active.current === id) active.current = null;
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
        <p>{t('api.measure.description')}</p>
      </header>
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
                edit={selection?.location && onEdit ? () => onEdit(selection.location!) : undefined}
              />
            </>
          )}
        </div>
        <form onSubmit={handleSubmit}>
          <fieldset className="api-measure-plan">
            <legend>{t('api.measure.plan')}</legend>
            <div className="api-measure-modes" role="group" aria-label={t('api.measure.plan')}>
              {([true, false] as const).map((mode) => (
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
                { label: t('api.load.count'), max: 60, value: count, change: setCount },
                { label: t('api.measure.concurrency'), max: 8, value: slots, change: setSlots },
                {
                  label: t('api.measure.interval'),
                  max: 10,
                  value: interval,
                  change: setIntervalSeconds,
                },
              ].map(({ label, max, value, change }) => (
                <label key={label}>
                  <span>
                    {label} <small aria-hidden="true">1–{max}</small>
                  </span>
                  <input
                    aria-label={label}
                    type="number"
                    min={1}
                    max={max}
                    step={1}
                    required
                    value={value}
                    disabled={busy}
                    aria-invalid={!valid(value, max)}
                    onChange={(e) => change(e.target.value)}
                  />
                </label>
              ))}
            </div>
            {configured && Number(count) > 1 && (
              <div className="api-measure-schedule" aria-label={t('api.measure.schedule')}>
                <span>{t('api.measure.schedule')}</span>
                <div className="api-measure-batches">
                  {groups.flatMap((group) => {
                    const batches = Math.ceil(group.count / group.slots);
                    return Array.from({ length: batches }, (_, i) => {
                      const slots = Math.min(group.slots, group.count - i * group.slots);
                      return (
                        <i
                          key={group.group + i}
                          data-phase={group.group}
                          aria-hidden="true"
                          style={{
                            height: (slots / Math.max(...groups.map((g) => g.slots))) * 100 + '%',
                          }}
                        />
                      );
                    });
                  })}
                </div>
                <div className="api-measure-schedule-key">
                  {groups.map((group) => (
                    <span key={group.group} data-phase={group.group}>
                      {t('api.measure.scheduleBatches', {
                        slots: group.slots,
                        batches: Math.ceil(group.count / group.slots),
                      })}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {configured && compare && groups.length === 1 && Number(count) > 1 && (
              <p className="api-measure-note">{t('api.measure.compareMin')}</p>
            )}
            <div className="api-measure-launch">
              <p>
                {configured
                  ? groups.length === 2
                    ? t('api.measure.comparePlan', {
                        count: Number(count),
                        baseline: groups[0].count,
                        parallel: groups[1].count,
                        slots: groups[1].slots,
                      })
                    : t('api.measure.fixedPlan', { count: Number(count), slots: groups[0].slots })
                  : t('api.measure.validPlan')}
              </p>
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
      {error && (
        <p role="alert" className="api-measure-error">
          {error}
        </p>
      )}
      {run && <ServerMeasurementResults key={run.id} run={run} />}
    </section>
  );
}
