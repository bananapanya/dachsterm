import { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { useTranslation } from '../../../lib/i18n';
import { useApiEditors } from '../ApiEditors';
import { EditorFontSize } from '../EditorFontSize';
import { Icon } from '../../../components/Icon';
import { useResponseCopy } from './useResponseCopy';
import { responseBytes, responseText, contentType } from './responseModel';
import { ResponseTree } from './ResponseTree';
import { formatBody } from '../request/formatBody';
import type { AddCheck, AddExtraction, HttpResponse } from './types';

const inlineTags = [
  'article',
  'section',
  'div',
  'p',
  'span',
  'strong',
  'b',
  'em',
  'i',
  's',
  'small',
  'sup',
  'sub',
  'br',
  'hr',
  'pre',
  'code',
  'blockquote',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
];
export function inertHtml(source: string) {
  const html = DOMPurify.sanitize(source, {
    ALLOWED_TAGS: inlineTags,
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
    html
  );
}
type BodyProps = {
  response: HttpResponse;
  onCheck?: AddCheck;
  onExtract?: AddExtraction;
  previous: HttpResponse | null;
  onSaveToFile: () => void;
};
export function ResponseBody(props: BodyProps) {
  const t = useTranslation();
  const coding = props.response.headers
    .filter((h) => h.name.toLowerCase() === 'content-encoding')
    .map((h) => h.value)
    .join(', ');
  if (!props.response.decoded && coding && coding.toLowerCase() !== 'identity')
    return (
      <div className="api-response-details">
        <p>{t('api.encodedBody', { coding })}</p>
        <button onClick={props.onSaveToFile}>{t('api.resendFile')}</button>
      </div>
    );
  return <DecodedBody {...props} />;
}
function FormattedCode({
  source,
  language,
  format,
  onReady,
}: {
  source: string;
  language: 'json' | 'xml' | 'html' | 'plaintext';
  format: boolean;
  onReady: (handle: { find?(): void }) => void;
}) {
  const t = useTranslation();
  const { CodeEditor } = useApiEditors();
  type FormatResult = { text: string } | { failed: true };
  const [html, setHtml] = useState<{ source: string; result: FormatResult } | null>(null);
  useEffect(() => {
    if (!format || language !== 'html') return;
    const worker = new Worker(new URL('./formatHtml.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = ({ data }: MessageEvent<FormatResult>) => setHtml({ source, result: data });
    worker.onerror = () => setHtml({ source, result: { failed: true } });
    worker.postMessage(source);
    return () => worker.terminate();
  }, [source, language, format]);
  const formatted = useMemo((): FormatResult | null => {
    if (!format || language === 'plaintext') return { text: source };
    if (language === 'html') return null;
    try {
      return { text: formatBody(language, source) };
    } catch {
      return { failed: true };
    }
  }, [language, source, format]);
  const result = format && language === 'html' && html?.source === source ? html.result : formatted;
  return (
    <>
      {!result && (
        <span role="status" className="api-body-notice">
          {t('api.formatting')}
        </span>
      )}
      {result && 'failed' in result && (
        <span role="status" className="api-body-notice">
          {t('api.formatFallback')}
        </span>
      )}
      <CodeEditor
        value={result && 'text' in result ? result.text : source}
        language={language}
        readOnly
        ariaLabel={t('api.bodyCode')}
        onReady={onReady}
      />
    </>
  );
}
function DecodedBody({ response, previous, onCheck, onExtract, onSaveToFile }: BodyProps) {
  const t = useTranslation(),
    { DiffEditor, Pdf } = useApiEditors();
  const mime = contentType(response);
  // Only what the preview can draw starts there. An SVG or an icon opens as text, not blank.
  const binary = /^(?:image\/(?:png|jpeg|webp|gif|bmp|avif)|application\/pdf)\b/i.test(mime);
  const [mode, setMode] = useState<'code' | 'tree' | 'preview' | 'diff'>(
    binary ? 'preview' : 'code',
  );
  const [format, setFormat] = useState(true);
  const [treeOpened, setTreeOpened] = useState(false);
  const [depth, setDepth] = useState('auto');
  const pendingFind = useRef(false);
  const handleRef = useRef<{ find?(): void } | null>(null);
  const [encoding, setEncoding] = useState('');
  const [filter, setFilter] = useState('');
  const [showLarge, setShowLarge] = useState(false);
  const [error, setError] = useState('');
  const { copy, copied, failed } = useResponseCopy<boolean>();
  const bytes = useMemo(() => responseBytes(response.bodyBase64), [response]);
  const source = useMemo(
    () => (binary && mode === 'preview' ? '' : responseText(bytes, mime, encoding)),
    [bytes, mime, encoding, mode, binary],
  );
  const isHtml =
    /^text\/html\b/i.test(mime) || /^\s*(?:<!doctype\s+html\b|<html[\s>])/i.test(source);
  const xml = !isHtml && (/xml/i.test(mime) || source.trimStart().startsWith('<'));
  const structured = xml || /json/i.test(mime) || /^[{[]/.test(source.trimStart());
  const preview =
    /^text\/html\b|^image\/(?:png|jpeg|webp|gif|bmp|avif)\b|^application\/pdf\b/i.test(mime);
  const language = isHtml ? 'html' : xml ? 'xml' : structured ? 'json' : 'plaintext';
  const large = bytes.length > 2 * 1024 * 1024;
  const html = useMemo(
    () => (mode === 'preview' && /^text\/html\b/i.test(mime) ? inertHtml(source) : null),
    [mime, mode, source],
  );
  const old = useMemo(
    () =>
      mode === 'diff' && previous
        ? responseText(responseBytes(previous.bodyBase64), contentType(previous), encoding)
        : '',
    [previous, mode, encoding],
  );
  const actual =
    (mode === 'preview' && !preview) || (mode === 'tree' && !structured) ? 'code' : mode;
  return (
    <div
      className="api-response-body"
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === 'f' &&
          !(event.target as HTMLElement).closest('.monaco-editor')
        ) {
          event.preventDefault();
          if (actual === 'code' && (!large || showLarge)) handleRef.current?.find?.();
          else {
            pendingFind.current = true;
            setMode('code');
            setShowLarge(true);
          }
        }
      }}
    >
      {response.truncated && (
        <div role="status">
          {t('api.truncated')} <button onClick={onSaveToFile}>{t('api.resendFile')}</button>
        </div>
      )}
      <div className="api-body-tools">
        <div className="api-response-modes" role="group" aria-label={t('api.bodyView')}>
          {(
            [
              ['code', 'api.bodyCode', true],
              ['tree', 'api.pretty', structured],
              ['preview', 'api.preview', preview],
              ['diff', 'api.compare', !!previous],
            ] as const
          )
            .filter(([, , available]) => available)
            .map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={actual === key}
                onClick={() => {
                  setMode(key);
                  if (key === 'tree') setTreeOpened(true);
                }}
              >
                {t(label)}
              </button>
            ))}
        </div>
        {actual === 'code' && language !== 'plaintext' && (
          <button
            type="button"
            className="api-body-format"
            aria-pressed={format}
            title={t('api.formatHint')}
            onClick={() => setFormat(!format)}
          >
            {t('api.formatted')}
          </button>
        )}
        {(actual === 'code' || actual === 'diff') && <EditorFontSize />}
        {actual === 'tree' && (
          <>
            <input
              aria-label={xml ? 'XPath' : 'JSONPath'}
              placeholder={xml ? 'XPath' : 'JSONPath'}
              title={xml ? t('api.soap.xpath') : undefined}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <label className="api-tree-depth">
              {t('api.depth')}
              <select value={depth} onChange={(event) => setDepth(event.target.value)}>
                <option value="auto">{t('api.autoDepth')}</option>
                {[0, 1, 2, 3].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </>
        )}
        {!binary && (
          <select
            aria-label={t('api.encoding')}
            value={encoding}
            onChange={(e) => setEncoding(e.target.value)}
          >
            <option value="">{t('api.autoEncoding')}</option>
            {['utf-8', 'euc-kr', 'utf-16le', 'utf-16be', 'shift_jis', 'windows-1252'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {!binary && (
          <button
            type="button"
            className="api-copy-body"
            title={t('api.response.copyBody')}
            aria-label={t('api.response.copyBody')}
            onClick={() => void copy(source, true)}
          >
            <Icon name={copied ? 'check' : 'copy'} size={15} />
          </button>
        )}
      </div>
      <span className="sr-only" role="status">
        {copied && t('api.response.copiedBody')}
      </span>
      {failed && (
        <p role="alert" className="api-body-notice">
          {t('api.copyFailed')}
        </p>
      )}
      {treeOpened && structured && (
        <div className="api-body-tree-panel" hidden={actual !== 'tree'}>
          {large && !showLarge ? (
            <button className="api-expand-large" onClick={() => setShowLarge(true)}>
              {t('api.openPretty')}
            </button>
          ) : (
            <ResponseTree
              key={depth}
              depth={depth}
              onCheck={onCheck}
              onExtract={onExtract}
              source={source}
              filter={filter}
              xml={xml}
            />
          )}
        </div>
      )}
      {actual === 'code' ? (
        large && !showLarge ? (
          <button className="api-expand-large" onClick={() => setShowLarge(true)}>
            {t('api.openFormatted')}
          </button>
        ) : (
          <FormattedCode
            source={source}
            language={language}
            format={format}
            onReady={(handle) => {
              handleRef.current = handle;
              if (pendingFind.current) {
                pendingFind.current = false;
                handle.find?.();
              }
            }}
          />
        )
      ) : actual === 'preview' ? (
        html !== null ? (
          <iframe sandbox="" referrerPolicy="no-referrer" title={t('api.preview')} srcDoc={html} />
        ) : /^application\/pdf\b/i.test(mime) ? (
          error ? (
            <p role="alert">{error}</p>
          ) : (
            <Pdf data={response.bodyBase64} fail={setError} />
          )
        ) : (
          <img
            alt={t('api.preview')}
            src={'data:' + mime.split(';')[0] + ';base64,' + response.bodyBase64}
          />
        )
      ) : actual === 'diff' ? (
        <DiffEditor
          original={old}
          modified={source}
          language={language}
          layout="inline"
          readOnly
          ariaLabel={t('api.compare')}
        />
      ) : null}
    </div>
  );
}
