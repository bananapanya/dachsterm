import { ApiTabLabel, revealFocusedTab, revealTab } from '../ApiTabLabel';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from 'react';
import { ContextMenu, anchorBelow, type MenuPoint } from '../../../components/ContextMenu';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { formatBytes } from '../../../lib/formatBytes';
import { ResponseBody } from './ResponseBody';
import { useResponseCopy } from './useResponseCopy';
import { CheckResults } from './CheckResults';
import { curlOf, responseFileName } from './responseModel';
import { soapFault } from './soapFault';
import type { AddCheck, AddExtraction, HttpHeader, HttpHop, HttpResponse } from './types';
import './response.css';

const sections = ['body', 'headers', 'cookies', 'timeline', 'sent', 'checks'] as const;
const timing = ['dnsMs', 'connectMs', 'tlsMs', 'sendMs', 'waitMs', 'downloadMs'] as const;
type Cookie = { name: string; domain: string; path: string; secure: boolean };

function Headers({ values }: { values: HttpHeader[] }) {
  const t = useTranslation();
  const { copy, copied, failed } = useResponseCopy<HttpHeader>();
  return (
    <>
      {failed && <p role="alert">{t('api.copyFailed')}</p>}
      <span className="sr-only" role="status">
        {copied && t('api.request.copiedHeaderValue', { name: copied.name })}
      </span>
      <table className="api-headers" aria-label={t('api.response.headers')}>
        <colgroup>
          <col className="api-header-name" />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{t('api.request.key')}</th>
            <th scope="col">{t('api.request.value')}</th>
          </tr>
        </thead>
        <tbody>
          {values.map((h, i) => (
            <tr key={i}>
              <th scope="row">{h.name}</th>
              <td>
                <div className="api-header-value">
                  <span>{h.value}</span>
                  <button
                    type="button"
                    title={t('api.request.copyHeaderValue', { name: h.name })}
                    aria-label={t('api.request.copyHeaderValue', { name: h.name })}
                    onClick={() => void copy(h.value, h)}
                  >
                    <Icon name={copied === h ? 'check' : 'copy'} size={13} />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
function Cookies({ root, response }: { root: string; response: HttpResponse }) {
  const t = useTranslation();
  const [cookies, setCookies] = useState<Cookie[]>([]);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    call<Cookie[]>('api_cookies', { root }).then(
      (v) => {
        if (live) setCookies(v);
      },
      (e) => {
        if (live) setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [root, response, version]);
  return (
    <div className="api-response-details">
      <Headers values={response.headers.filter((h) => h.name.toLowerCase() === 'set-cookie')} />
      <h3>{t('api.cookieJar')}</h3>
      {!cookies.length && <p>{t('api.noCookies')}</p>}
      {cookies.length > 0 && (
        <>
          <table>
            <tbody>
              {cookies.map((c) => (
                <tr key={JSON.stringify([c.name, c.domain, c.path])}>
                  <th>{c.name}</th>
                  <td>{c.domain}</td>
                  <td>{c.path}</td>
                  <td>{c.secure ? 'Secure' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            onClick={() =>
              void call('api_cookies_clear', { root }).then(
                () => setVersion((v) => v + 1),
                (e) => setError(errorText(e)),
              )
            }
          >
            {t('api.clearCookies')}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function Timeline({ hops }: { hops: HttpHop[] }) {
  const t = useTranslation();
  return (
    <div className="api-response-details api-timeline">
      {hops.map((hop, i) => {
        const total = timing.reduce((n, k) => n + (hop[k] ?? 0), 0);
        return (
          <section key={i}>
            <h3>
              {hop.status} · {hop.url}
            </h3>
            {hop.httpVersion && <span>{hop.httpVersion} </span>}
            {hop.reused && <span>{t('api.reused')}</span>}
            <ol className="api-timing-list">
              {timing.map((key, index) => {
                const duration = hop[key];
                if (duration == null) return null;
                const start = timing
                  .slice(0, index)
                  .reduce((sum, previous) => sum + (hop[previous] ?? 0), 0);
                const style = {
                  '--timing-start': (total ? (start / total) * 100 : 0) + '%',
                  '--timing-width': (total ? (duration / total) * 100 : 0) + '%',
                } as CSSProperties;
                return (
                  <li key={key} className="api-timing-stage" style={style}>
                    <span>{t(`api.${key}`)}</span>
                    <span className="api-timing-track" aria-hidden="true">
                      <i />
                    </span>
                    <span className="api-timing-ms">{duration.toFixed(1)} ms</span>
                  </li>
                );
              })}
            </ol>
            {hop.tlsVersion && (
              <details>
                <summary>{hop.tlsVersion}</summary>
                <pre>{hop.certificate}</pre>
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}
export default function ResponsePane({
  response,
  previous,
  root,
  onSaveToFile,
  onSaveExample,
  layoutControl,
  onCheck,
  onExtract,
  preferChecks = false,
}: {
  response: HttpResponse;
  preferChecks?: boolean;
  layoutControl?: ReactNode;
  previous: HttpResponse | null;
  root: string;
  onSaveToFile: () => void;
  onCheck?: AddCheck;
  onExtract?: AddExtraction;
  onSaveExample?: () => void;
}) {
  const t = useTranslation();
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const nav = useRef<HTMLElement>(null);
  const [section, setSection] = useState<(typeof sections)[number]>(
    preferChecks ? 'checks' : 'body',
  );
  useLayoutEffect(() => {
    const selected = nav.current?.querySelector('button[aria-pressed="true"]');
    if (selected && nav.current) revealTab(nav.current, selected);
  }, [section, response]);
  const fault = useMemo(() => soapFault(response), [response]);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  // Reset body-local display state when another request completes.
  const [shown, setShown] = useState(response);
  const [generation, setGeneration] = useState(0);
  if (shown !== response) {
    setShown(response);
    setGeneration(generation + 1);
    setSaveError('');
    if (preferChecks) setSection('checks');
  }
  // The bytes that arrived are saved as they are, so a POST is not sent a second time.
  const actions = [
    ...(response.bodyBase64 && !response.truncated
      ? [
          {
            label: t('api.response.saveBody'),
            run: () =>
              void call('api_response_save', {
                name: responseFileName(response),
                bodyBase64: response.bodyBase64,
              }).catch((e: unknown) => setSaveError(errorText(e))),
          },
        ]
      : []),
    ...(onSaveExample ? [{ label: t('api.saveExample'), run: onSaveExample }] : []),
  ];
  return (
    <section aria-label={t('api.response')} className="api-response">
      <header className="api-response-header">
        <nav
          ref={nav}
          onFocus={revealFocusedTab}
          className="api-response-nav"
          aria-label={t('api.response')}
        >
          {sections.map((s) => (
            <button key={s} aria-pressed={s === section} onClick={() => setSection(s)}>
              <ApiTabLabel>
                {t(s === 'checks' ? 'api.check.result.title' : `api.response.${s}`) +
                  (s === 'headers' ? ` (${response.headers.length})` : '')}
              </ApiTabLabel>
            </button>
          ))}
        </nav>
        <div className="api-response-summary">
          <strong data-status={Math.floor(response.status / 100)}>
            {response.status} {response.reason}
          </strong>{' '}
          <span>{response.elapsedMs.toFixed(1)} ms</span>{' '}
          <span>
            {response.truncated && '≥ '}
            {formatBytes(response.size)}
          </span>
          {response.sourceName && <span>{t('api.origin.via', { name: response.sourceName })}</span>}
          {response.tlsUnverified && <strong className="api-warning">{t('api.unverified')}</strong>}
          {!!response.extractionErrors?.length && (
            <button className="api-warning" onClick={() => setSection('checks')}>
              {t('api.vars.extractionErrors', { count: response.extractionErrors.length })}
            </button>
          )}
          {layoutControl}
          {!!actions.length && (
            <button
              type="button"
              className="api-response-more"
              aria-haspopup="menu"
              aria-expanded={!!menu}
              aria-label={t('api.request.responseActions')}
              title={t('api.request.responseActions')}
              onClick={(event) => setMenu(anchorBelow(event.currentTarget))}
            >
              <Icon name="more" size={15} />
            </button>
          )}
          {menu && !!actions.length && (
            <ContextMenu
              at={menu}
              label={t('api.request.responseActions')}
              close={() => setMenu(null)}
              items={actions}
            />
          )}
        </div>
      </header>
      {saveError && (
        <p role="alert" className="api-body-notice">
          {saveError}
        </p>
      )}
      {fault && (
        <div role="alert" className="api-warning api-soap-fault">
          <strong>SOAP Fault · {fault.code}</strong>
          <p>{fault.reason}</p>
          {fault.detail && (
            <details open>
              <summary>{t('api.soap.detail')}</summary>
              <pre>{fault.detail}</pre>
            </details>
          )}
        </div>
      )}
      {section === 'body' && (
        <ResponseBody
          key={generation}
          onCheck={onCheck}
          onExtract={onExtract}
          response={response}
          previous={previous}
          onSaveToFile={onSaveToFile}
        />
      )}
      {section === 'checks' && (
        <div className="api-response-details">
          <CheckResults key={generation} checks={response.checks ?? []} />
          {!!response.extractionErrors?.length && (
            <ul aria-label={t('api.vars.extract')}>
              {response.extractionErrors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {section === 'headers' && (
        <div className="api-response-details">
          <Headers values={response.headers} />
        </div>
      )}
      {section === 'cookies' && <Cookies root={root} response={response} />}
      {section === 'timeline' && <Timeline hops={response.timeline} />}
      {section === 'sent' && (
        <div className="api-response-details">
          <p>
            {response.sent.method} {response.sent.url}
          </p>
          <Headers values={response.sent.headers} />
          <pre>{response.sent.body}</pre>
          <button
            onClick={() =>
              void navigator.clipboard
                .writeText(curlOf(response.sent))
                .catch(() => setError(t('api.copyFailed')))
            }
          >
            {t('api.copyCurl')}
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </section>
  );
}
