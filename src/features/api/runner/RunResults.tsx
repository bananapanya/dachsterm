import { useMemo, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { cellId, stats, type Choice, type Message, type Result } from './model';

const PAGE = 20;
export default function RunResults({
  root,
  result,
  details,
  running,
  items,
}: {
  root: string;
  result: Result;
  details: ReadonlyMap<string, Message>;
  running: boolean;
  items: Choice[];
}) {
  const t = useTranslation();
  const [page, setPage] = useState(0),
    [focus, setFocus] = useState(''),
    [format, setFormat] = useState('json'),
    [error, setError] = useState('');
  const cells = useMemo(() => new Map(result.cells.map((c) => [cellId(c), c])), [result.cells]);
  const summary = useMemo(() => stats(result.cells), [result.cells]);
  const requests = useMemo(() => {
    const byPath = new Map(items.map((item) => [item.path, item]));
    return result.requests.map((path) => {
      const choice = byPath.get(path);
      return {
        path,
        name:
          choice?.name ||
          path
            .split('/')
            .pop()!
            .replace(/\.req\.json$/i, ''),
        method: choice?.method,
      };
    });
  }, [items, result.requests]);
  const pages = Math.ceil(result.iterations / PAGE),
    current = Math.min(page, pages - 1);
  const chosen = cells.get(focus),
    message = details.get(focus);
  return (
    <section className="api-run-results">
      <dl className="api-run-report-metrics" aria-label={t('api.runner.summary', summary)}>
        <div>
          <dt>{t('api.runner.completedRequests')}</dt>
          <dd>{summary.count}</dd>
        </div>
        <div data-passed="true">
          <dt>{t('api.runner.passed')}</dt>
          <dd>{summary.passed}</dd>
        </div>
        <div data-passed={summary.failed ? 'false' : undefined}>
          <dt>{t('api.runner.failed')}</dt>
          <dd>{summary.failed}</dd>
        </div>
        <div>
          <dt>{t('api.runner.meanDuration')}</dt>
          <dd>
            {summary.mean} <small>ms</small>
          </dd>
        </div>
        <div>
          <dt>{t('api.runner.maxDuration')}</dt>
          <dd>
            {summary.max} <small>ms</small>
          </dd>
        </div>
      </dl>
      {result.cancelled && <p role="status">{t('api.runner.cancelled')}</p>}
      {running && (
        <p role="status">
          {t('api.runner.progress', {
            completed: result.cells.length,
            total: result.requests.length * result.iterations,
          })}
        </p>
      )}
      <header className="api-run-report-tools">
        <h3>{t('api.runner.matrix')}</h3>
        {!running && (
          <div className="api-run-report-export">
            <select
              value={format}
              aria-label={t('api.runner.format')}
              onChange={(e) => setFormat(e.target.value)}
            >
              <option value="json">JSON</option>
              <option value="html">HTML</option>
              <option value="junit">JUnit XML</option>
            </select>
            <button
              type="button"
              onClick={() =>
                void call('api_runner_export', { root, id: result.id, format }).catch((e) =>
                  setError(errorText(e)),
                )
              }
            >
              <Icon name="download" size={15} />
              {t('api.runner.export')}
            </button>
          </div>
        )}
      </header>
      <div className="api-run-matrix">
        <table aria-label={t('api.runner.matrix')}>
          <thead>
            <tr>
              <th scope="col">{t('api.runner.iteration')}</th>
              {requests.map((item) => (
                <th key={item.path} title={item.path} scope="col">
                  <span className="api-run-report-request">
                    {item.method && <small>{item.method}</small>}
                    {item.name}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: Math.min(PAGE, result.iterations - current * PAGE) }, (_, i) => {
              const iteration = i + current * PAGE;
              return (
                <tr key={iteration}>
                  <th scope="row">{iteration + 1}</th>
                  {requests.map((item, step) => {
                    const id = cellId({ iteration, step }),
                      c = cells.get(id);
                    if (!c)
                      return (
                        <td key={item.path}>
                          <span title={t('api.runner.unrun')}>—</span>
                        </td>
                      );
                    const verdict = t(c.passed ? 'api.runner.passed' : 'api.runner.failed');
                    return (
                      <td key={item.path}>
                        <button
                          type="button"
                          data-passed={String(c.passed)}
                          aria-pressed={focus === id}
                          aria-label={[
                            verdict,
                            item.name,
                            t('api.runner.iterationNumber', { iteration: iteration + 1 }),
                            Math.round(c.elapsedMs) + ' ms',
                          ].join(' · ')}
                          onClick={() => setFocus(id)}
                        >
                          <span className="api-run-report-verdict">
                            <Icon name={c.passed ? 'check' : 'close'} size={13} />
                            {verdict}
                          </span>
                          <span className="api-run-report-time">{Math.round(c.elapsedMs)} ms</span>
                        </button>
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
      {chosen && (
        <section className="api-run-cell">
          <header className="api-run-report-detail">
            <h3 title={requests[chosen.step].path}>{requests[chosen.step].name}</h3>
            <span>{t('api.runner.iterationNumber', { iteration: chosen.iteration + 1 })}</span>
          </header>
          <p className="api-run-report-meta">
            {chosen.status != null && (
              <strong>
                {requests[chosen.step].method === 'TCP' ? '' : 'HTTP '}
                {chosen.status} ·{' '}
              </strong>
            )}
            {chosen.size} B · {Math.round(chosen.elapsedMs)} ms
          </p>
          {message?.error && <p role="alert">{message.error}</p>}
          {message?.detail && (
            <div className="api-run-report-payload">
              <div>
                <h4>{t('api.runner.sent')}</h4>
                <pre>
                  {[
                    [message.detail.method, message.detail.url].filter(Boolean).join(' '),
                    message.detail.sent,
                  ]
                    .filter(Boolean)
                    .join('\n')}
                </pre>
              </div>
              <div>
                <h4>{t('api.runner.received')}</h4>
                <pre>{message.detail.received}</pre>
              </div>
            </div>
          )}
          {chosen.extractionErrors > 0 && (
            <p>{t('api.runner.extractErrors', { count: chosen.extractionErrors })}</p>
          )}
          {chosen.checks.length > 0 && (
            <ul className="api-run-report-checks">
              {chosen.checks.map((r, i) => (
                <li key={i}>
                  <span data-passed={String(r.passed)}>
                    {t(r.passed ? 'api.runner.passed' : 'api.runner.failed')}
                  </span>{' '}
                  · {r.label}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
