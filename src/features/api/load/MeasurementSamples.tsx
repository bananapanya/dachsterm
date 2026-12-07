import { useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { formatBody } from '../request/formatBody';
import { privateField } from '../request/model';
import { number } from './measurementChartData';
import { isServerError, type ServerRun, type ServerSample } from './serverRun';

function ResponseDetail({ sample, archived }: { sample: ServerSample; archived?: boolean }) {
  const t = useTranslation();
  const [format, setFormat] = useState(true);
  const response = sample.response;
  const formatted = useMemo(() => {
    if (!response?.body || response.encoding !== 'text' || response.truncated) return;
    const { contentType: mime, body } = response;
    const kind =
      /json/i.test(mime) || /^[{[]/.test(body.trimStart())
        ? 'json'
        : /xml/i.test(mime)
          ? 'xml'
          : null;
    if (kind) {
      try {
        return formatBody(kind, body);
      } catch {
        /* Keep the received text. */
      }
    }
  }, [response]);
  return (
    <section
      className="api-measure-detail"
      aria-label={t('api.measure.requestDetail', { index: sample.index })}
    >
      <header>
        <h4>{t('api.measure.requestDetail', { index: sample.index })}</h4>
        <span className={isServerError(sample) ? 'api-measure-error' : undefined}>
          {sample.status == null ? t('api.measure.transportError') : 'HTTP ' + sample.status}
        </span>
        <span>{t('api.measure.ms', { value: number(sample.elapsedMs) })}</span>
      </header>
      {sample.error && <p className="api-measure-error">{sample.error}</p>}
      {response ? (
        <>
          <details className="api-measure-detail-headers">
            <summary>
              {t('api.measure.responseHeaders')} ({response.headers.length}
              {response.headersTruncated ? '+' : ''})
            </summary>
            {response.headersTruncated && <p>{t('api.measure.headersClipped')}</p>}
            {response.headers.length ? (
              <dl>
                {response.headers.map((header, i) => (
                  <div key={i}>
                    <dt>{header.name}</dt>
                    <dd>{privateField(header.name) ? '••••' : header.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>{t('api.measure.noHeaders')}</p>
            )}
          </details>
          <div className="api-measure-detail-body">
            <h5>{t('api.measure.responseBody')}</h5>
            <span>{response.contentType}</span>
            {formatted !== undefined && (
              <button type="button" aria-pressed={format} onClick={() => setFormat(!format)}>
                {t('api.measure.formatBody')}
              </button>
            )}
          </div>
          <p className="api-measure-note">
            {response.encoding === 'base64' && t('api.measure.binaryBase64') + ' · '}
            {t(
              response.truncated && response.bytes > 16 * 1024
                ? 'api.measure.bodyClipped'
                : 'api.measure.receivedBytes',
              { bytes: number(response.bytes) },
            )}
          </p>
          {response.body ? (
            <pre tabIndex={0} aria-label={t('api.measure.responseBody')}>
              {format && formatted !== undefined ? formatted : response.body}
            </pre>
          ) : (
            <p>{t('api.measure.emptyResponseBody')}</p>
          )}
        </>
      ) : (
        <div className="api-measure-note">
          {archived && sample.responseBytes != null && (
            <p>{t('api.measure.receivedBytes', { bytes: number(sample.responseBytes) })}</p>
          )}
          <p>{t(archived ? 'api.measure.archivedResponse' : 'api.measure.noResponse')}</p>
        </div>
      )}
    </section>
  );
}

export function MeasurementSamples({ run }: { run: ServerRun }) {
  const t = useTranslation();
  const [selected, setSelected] = useState<number>();
  const [first] = useState(run.samples[0].index);
  const id = useId();
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const samples = useMemo(() => [...run.samples].sort((a, b) => a.index - b.index), [run.samples]);
  const sample = samples.find((s) => s.index === (selected ?? first)) ?? samples[0];
  const compare = run.groups.length === 2;
  return (
    <section className="api-measure-inspector">
      <h3>{t('api.measure.samples')}</h3>
      <div className="api-measure-inspector-grid">
        <div className="api-measure-sample-scroll">
          <table aria-label={t('api.measure.samples')}>
            <thead>
              <tr>
                <th scope="col">{t('api.measure.sample')}</th>
                {compare && <th scope="col">{t('api.measure.groupColumn')}</th>}
                <th scope="col">{t('api.measure.status')}</th>
                <th scope="col">{t('api.measure.elapsed')}</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((s, i) => (
                <tr
                  key={s.index}
                  data-selected={sample.index === s.index}
                  onClick={() => setSelected(s.index)}
                >
                  <th scope="row">
                    <button
                      type="button"
                      aria-controls={id}
                      aria-pressed={s.index === sample.index}
                      ref={(el) => {
                        if (el) buttons.current.set(s.index, el);
                        else buttons.current.delete(s.index);
                      }}
                      tabIndex={s.index === sample.index ? 0 : -1}
                      onKeyDown={(e) => {
                        const next =
                          e.key === 'ArrowDown'
                            ? Math.min(i + 1, samples.length - 1)
                            : e.key === 'ArrowUp'
                              ? Math.max(0, i - 1)
                              : e.key === 'Home'
                                ? 0
                                : e.key === 'End'
                                  ? samples.length - 1
                                  : -1;
                        if (next < 0) return;
                        e.preventDefault();
                        setSelected(samples[next].index);
                        buttons.current.get(samples[next].index)?.focus();
                      }}
                      aria-label={t('api.measure.requestDetail', { index: s.index })}
                    >
                      {s.index}
                    </button>
                  </th>
                  {compare && (
                    <td>
                      {t(
                        s.group === 'baseline' ? 'api.measure.baseline' : 'api.measure.concurrent',
                      )}
                    </td>
                  )}
                  <td className={isServerError(s) ? 'api-measure-error' : undefined}>
                    {s.status ?? t('api.measure.transportError')}
                    {s.status !== null && s.error && (
                      <small> · {t('api.measure.transportError')}</small>
                    )}
                  </td>
                  <td>{t('api.measure.ms', { value: number(s.elapsedMs) })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div id={id}>
          <ResponseDetail key={sample.index} sample={sample} archived={run.archived} />
        </div>
      </div>
    </section>
  );
}
