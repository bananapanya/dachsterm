import { useMemo, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { cellId, stats, type Message, type Result } from './model';

const PAGE = 20;
export default function RunResults({
  root,
  result,
  details,
  running,
}: {
  root: string;
  result: Result;
  details: ReadonlyMap<string, Message>;
  running: boolean;
}) {
  const t = useTranslation(),
    [page, setPage] = useState(0),
    [focus, setFocus] = useState(''),
    [format, setFormat] = useState('json'),
    [error, setError] = useState('');
  const cells = useMemo(() => new Map(result.cells.map((c) => [cellId(c), c])), [result.cells]);
  const summary = useMemo(() => stats(result.cells), [result.cells]);
  const pages = Math.ceil(result.iterations / PAGE),
    current = Math.min(page, pages - 1),
    cell = cells.get(focus),
    message = details.get(focus);
  return (
    <section className="api-run-results">
      <p>{t('api.runner.summary', summary)}</p>
      {result.cancelled && <p>{t('api.runner.cancelled')}</p>}
      {running && (
        <p role="status">
          {t('api.runner.progress', {
            completed: result.cells.length,
            total: result.requests.length * result.iterations,
          })}
        </p>
      )}
      <div className="api-run-matrix">
        <table>
          <thead>
            <tr>
              <th>{t('api.runner.iteration')}</th>
              {result.requests.map((p) => (
                <th key={p}>{p}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: Math.min(PAGE, result.iterations - current * PAGE) }, (_, i) => {
              const iteration = i + current * PAGE;
              return (
                <tr key={iteration}>
                  <th>{iteration + 1}</th>
                  {result.requests.map((p, step) => {
                    const id = cellId({ iteration, step }),
                      c = cells.get(id);
                    return (
                      <td key={p}>
                        {c ? (
                          <button
                            data-passed={String(c.passed)}
                            aria-pressed={focus === id}
                            onClick={() => setFocus(id)}
                          >
                            {t(c.passed ? 'api.runner.passed' : 'api.runner.failed')} ·{' '}
                            {Math.round(c.elapsedMs)} ms
                          </button>
                        ) : (
                          <span title={t('api.runner.unrun')}>—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="api-run-bar">
          <button disabled={current === 0} onClick={() => setPage(current - 1)}>
            {t('api.runner.prev')}
          </button>
          {t('api.runner.page', { current: current + 1, total: pages })}
          <button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>
            {t('api.runner.next')}
          </button>
        </div>
      )}
      {cell && (
        <section className="api-run-cell">
          <h3>{result.requests[cell.step]}</h3>
          <p>
            {cell.status} · {cell.size} B · {Math.round(cell.elapsedMs)} ms
          </p>
          {message?.error && <p role="alert">{message.error}</p>}
          {message?.detail && (
            <>
              <h4>{t('api.runner.sent')}</h4>
              <pre>
                {[
                  [message.detail.method, message.detail.url].filter(Boolean).join(' '),
                  message.detail.sent,
                ]
                  .filter(Boolean)
                  .join('\n')}
              </pre>
              <h4>{t('api.runner.received')}</h4>
              <pre>{message.detail.received}</pre>
            </>
          )}
          {cell.extractionErrors > 0 && (
            <p>{t('api.runner.extractErrors', { count: cell.extractionErrors })}</p>
          )}
          {cell.checks.length > 0 && (
            <ul>
              {cell.checks.map((r, i) => (
                <li key={i}>
                  {t(r.passed ? 'api.runner.passed' : 'api.runner.failed')} · {r.label}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!running && (
        <div className="api-run-bar">
          <select
            aria-label={t('api.runner.format')}
            value={format}
            onChange={(e) => setFormat(e.target.value)}
          >
            <option value="json">JSON</option>
            <option value="html">HTML</option>
            <option value="junit">JUnit XML</option>
          </select>
          <button
            onClick={() =>
              void call('api_runner_export', { root, id: result.id, format }).catch((e) =>
                setError(errorText(e)),
              )
            }
          >
            {t('api.runner.export')}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
