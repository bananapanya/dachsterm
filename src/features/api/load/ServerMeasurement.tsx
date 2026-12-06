import { Channel } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { ServerMeasurementResults } from './ServerMeasurementResults';
import {
  measurementAcceptsBody,
  measurementMethods,
  measurementTypes,
  type MeasurementSeed,
} from './measurementSeed';
import type { ServerRun, ServerSample } from './serverRun';
import './serverMeasurement.css';

export default function ServerMeasurement({
  onBusyChange,
  initial,
}: { onBusyChange?: (busy: boolean) => void; initial?: MeasurementSeed } = {}) {
  const t = useTranslation();
  const [url, setUrl] = useState(initial?.url ?? '');
  const [method, setMethod] = useState(
    initial && !measurementMethods.includes(initial.method) ? '' : (initial?.method ?? 'GET'),
  );
  const [body, setBody] = useState(initial?.body ?? '');
  const [contentType, setContentType] = useState(
    initial && !measurementTypes.includes(initial.contentType)
      ? ''
      : (initial?.contentType ?? 'application/json'),
  );
  const acceptsBody = measurementAcceptsBody(method);
  const unresolved =
    !!initial &&
    (url.includes('{{') || /\/:\w+(?=\/|[?#]|$)/.test(url) || (acceptsBody && body.includes('{{')));
  const ready = !!url.trim() && !!method && (!acceptsBody || !!contentType) && !unresolved;
  const [count, setCount] = useState('12');
  const [concurrency, setConcurrency] = useState(2);
  const [interval, setIntervalSeconds] = useState('1');
  const [error, setError] = useState('');
  const [run, setRun] = useState<ServerRun | null>(null);
  const active = useRef<string | null>(null);
  const busy = run?.phase === 'running' || run?.phase === 'stopping';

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

  async function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (active.current || !ready) return;
    const endpoint = url.trim();
    if (!/^https?:\/\//i.test(endpoint)) {
      setError(t('api.measure.httpUrl'));
      return;
    }
    if (acceptsBody && new TextEncoder().encode(body).length > 16 * 1024) {
      setError(t('api.measure.bodyLimit'));
      return;
    }
    const id = crypto.randomUUID();
    const started = performance.now();
    const requestCount = Number(count);
    active.current = id;
    setError('');
    setRun({
      id,
      url: endpoint,
      method,
      count: requestCount,
      concurrency,
      phase: 'running',
      elapsedMs: 0,
      samples: [],
      started,
    });
    const onEvent = new Channel<ServerSample>();
    onEvent.onmessage = (sample) => {
      const elapsedMs = performance.now() - started;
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
          ...(acceptsBody ? { body, contentType } : {}),
          count: requestCount,
          concurrency,
          intervalMs: Number(interval) * 1000,
        },
        onEvent,
      });
      if (active.current === id) {
        const elapsedMs = performance.now() - started;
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
        const elapsedMs = performance.now() - started;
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
    >
      <header>
        <h2>{t('api.measure.title')}</h2>
        <p>{t('api.measure.description')}</p>
      </header>
      {initial && (
        <p className="api-measure-note">
          {t('api.measure.fromRequest')}
          {initial.omittedBody && ' ' + t('api.measure.omittedBody')}
        </p>
      )}
      <form onSubmit={(e) => void start(e)}>
        <div className="api-measure-target">
          <label>
            {t('api.request.method')}
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              required
              disabled={busy}
            >
              {!method && (
                <option value="" disabled>
                  {t('api.measure.chooseMethod', { method: initial?.method ?? '' })}
                </option>
              )}
              {measurementMethods.map((verb) => (
                <option key={verb} value={verb}>
                  {verb}
                </option>
              ))}
            </select>
          </label>
          <label className="api-measure-url">
            {t('api.measure.url')}
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://api.example.com/health"
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
              required
              disabled={busy}
            />
          </label>
        </div>
        {acceptsBody && (
          <div className="api-measure-payload">
            <label>
              Content-Type
              <select
                value={contentType}
                onChange={(e) => setContentType(e.target.value)}
                disabled={busy}
                required
              >
                {!contentType && (
                  <option value="" disabled>
                    {t('api.measure.chooseType', { type: initial?.contentType ?? '' })}
                  </option>
                )}
                {measurementTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('api.measure.body')}
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                disabled={busy}
                rows={3}
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
              />
            </label>
          </div>
        )}
        <div className="api-measure-settings">
          <label>
            {t('api.load.count')}
            <input
              type="number"
              min={1}
              max={60}
              step={1}
              required
              value={count}
              disabled={busy}
              onChange={(e) => setCount(e.target.value)}
            />
          </label>
          <label>
            {t('api.measure.concurrency')}
            <select
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              disabled={busy}
            >
              {[1, 2, 4, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('api.measure.interval')}
            <input
              type="number"
              min={1}
              max={10}
              step={1}
              required
              value={interval}
              disabled={busy}
              onChange={(e) => setIntervalSeconds(e.target.value)}
            />
          </label>
          {busy ? (
            <button type="button" disabled={run.phase === 'stopping'} onClick={() => void stop()}>
              {t('api.measure.stop')}
            </button>
          ) : (
            <button type="submit" className="primary" disabled={!ready}>
              {t('api.load.start')}
            </button>
          )}
        </div>
        {unresolved && (
          <p role="status" className="api-measure-note">
            {t('api.measure.resolveVariables')}
          </p>
        )}
        <p className="api-measure-note">{t('api.measure.batchHelp')}</p>
      </form>
      {error && (
        <p role="alert" className="api-measure-error">
          {error}
        </p>
      )}
      {run && <ServerMeasurementResults key={run.id} run={run} />}
    </section>
  );
}
