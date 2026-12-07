import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { Config, Layout, Mode } from './model';

type PreviewInput = {
  config: Pick<Config, 'encoding' | 'framing'>;
  layout: Layout | null;
  mode: Mode;
  value: unknown;
};
type Preview = {
  payloadBytes: number;
  wireBytes: number;
  hex: string;
  fields: Record<string, unknown> | null;
  truncated: boolean;
  fieldError: string | null;
};
type Settled = { input: PreviewInput; result?: Preview; error?: string };

function HexDump({ hex }: { hex: string }) {
  const t = useTranslation();
  const ref = useRef<HTMLPreElement>(null);
  const [perLine, setPerLine] = useState(8);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      // Measure in monospace character cells so zoom and font settings also fit.
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return;
      ctx.font = getComputedStyle(element).font;
      const columns = entry.contentRect.width / Math.max(1, ctx.measureText('0').width);
      setPerLine(columns >= 76 ? 16 : columns >= 42 ? 8 : 4);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const dump = useMemo(() => {
    const bytes = hex.slice(0, 4096 * 2).match(/../g) ?? [];
    const lines = [];
    for (let i = 0; i < bytes.length; i += perLine) {
      const row = bytes.slice(i, i + perLine);
      const offset = i.toString(16).toUpperCase().padStart(6, '0');
      const ascii = row
        .map((pair) => {
          const byte = Number.parseInt(pair, 16);
          return byte >= 32 && byte < 127 ? String.fromCharCode(byte) : '.';
        })
        .join('');
      lines.push(offset + '  ' + row.join(' ').padEnd(perLine * 3 - 1) + '  ' + ascii);
    }
    return lines.join('\n');
  }, [hex, perLine]);
  return (
    <pre className="tcp-wire-dump" aria-label={t('api.tcp.hexDump')} tabIndex={0} ref={ref}>
      {dump}
    </pre>
  );
}

export function useTcpWirePreview({
  encoding,
  framing,
  layout,
  mode,
  value,
  inputError,
  empty,
  active,
}: {
  encoding: Config['encoding'];
  framing: Config['framing'];
  layout?: Layout;
  mode: Mode;
  value: unknown;
  inputError?: string;
  empty: boolean;
  active: boolean;
}) {
  const input = useMemo(
    (): PreviewInput => ({
      config: { encoding, framing },
      layout: layout ?? null,
      mode,
      value,
    }),
    [encoding, framing, layout, mode, value],
  );
  const [settled, setSettled] = useState<Settled>();
  useEffect(() => {
    if (!active || empty || inputError) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void call<Preview>('api_tcp_preview', input).then(
        (result) => {
          if (live) setSettled({ input, result });
        },
        (e) => {
          if (live) setSettled({ input, error: errorText(e) });
        },
      );
    }, 180);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [active, empty, inputError, input]);
  const current = active && !empty && settled?.input === input ? settled : undefined;
  const error = inputError || current?.error;
  const preview = !error ? current?.result : undefined;
  return { error, preview, empty };
}

export function TcpWirePreview({
  state: { error, preview, empty },
  templated,
}: {
  state: ReturnType<typeof useTcpWirePreview>;
  templated: boolean;
}) {
  const t = useTranslation();
  const fields = Object.entries(preview?.fields ?? {});
  return (
    <section className="tcp-wire-preview" aria-label={t('api.tcp.preview')}>
      <header>
        <h3>{t('api.tcp.preview')}</h3>
      </header>
      {templated && <p className="tcp-compose-note">{t('api.tcp.beforeResolve')}</p>}
      {error ? (
        <p role="alert" className="tcp-compose-error">
          {error}
        </p>
      ) : !preview ? (
        <p className="tcp-compose-note">
          {t(empty ? 'api.tcp.emptyPreview' : 'api.tcp.loadingPreview')}
        </p>
      ) : (
        <>
          <dl className="tcp-wire-sizes">
            <div>
              <dt>{t('api.tcp.payloadBytes')}</dt>
              <dd>{preview.payloadBytes.toLocaleString()} B</dd>
            </div>
            <div>
              <dt>{t('api.tcp.wireBytes')}</dt>
              <dd>{preview.wireBytes.toLocaleString()} B</dd>
            </div>
          </dl>
          <span className="tcp-compose-note">{t('api.tcp.wireFormat')}</span>
          {preview.hex ? <HexDump hex={preview.hex} /> : <p>{t('api.tcp.noPayload')}</p>}
          {preview.truncated && (
            <p className="tcp-compose-note">
              {t('api.tcp.clippedPreview', {
                shown: Math.min(4096, preview.hex.length / 2).toLocaleString(),
                size: preview.wireBytes.toLocaleString(),
              })}
            </p>
          )}
          {preview.fieldError && (
            <p className="tcp-compose-error" role="alert">
              {preview.fieldError}
            </p>
          )}
          {fields.length > 0 && (
            <div className="tcp-decoded-fields">
              <table aria-label={t('api.tcp.parsedFields')}>
                <caption>{t('api.tcp.parsedFields')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('api.tcp.fieldName')}</th>
                    <th scope="col">{t('api.tcp.fieldValue')}</th>
                  </tr>
                </thead>
                <tbody>
                  {fields.map(([name, field]) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td>{typeof field === 'string' ? field : JSON.stringify(field)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
