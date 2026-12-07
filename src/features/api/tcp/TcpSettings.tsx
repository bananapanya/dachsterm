import { useState, type ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import '../../../components/settingRows.css';
import type { Config, Frame, Layout } from './model';

const initialFrame: Record<Frame['kind'], Frame> = {
  raw: { kind: 'raw' },
  delimiter: { kind: 'delimiter', hex: '0a' },
  fixed: { kind: 'fixed', width: 16 },
  length: { kind: 'length', width: 2, format: 'be', includesHeader: false },
};
const headerWidths = { be: [2, 4], le: [2, 4], ascii: [1, 2, 3, 4, 5, 6, 7, 8, 9] };

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="setting-row">
      <span>{label}</span>
      {children}
    </label>
  );
}

function NumericSetting({
  value,
  max,
  edit,
}: {
  value: number;
  max: number;
  edit(value: number): void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={1}
      max={max}
      step={1}
      value={text ?? value}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value.length && e.target.validity.valid) edit(e.target.valueAsNumber);
      }}
      onBlur={() => setText(null)}
    />
  );
}

export function TcpSettings({
  active,
  disabled,
  config: c,
  edit,
  layouts,
  editLayouts,
}: {
  active: boolean;
  disabled: boolean;
  config: Config;
  edit(v: Partial<Config>): void;
  layouts: Layout[];
  editLayouts(): void;
}) {
  const t = useTranslation();
  const [frameDrafts] = useState(() => new Map<string, Frame>());
  if (!active) return null;
  const f = c.framing;
  const layoutField = (key: 'sendLayout' | 'receiveLayout') => (
    <Setting label={t(key === 'sendLayout' ? 'api.tcp.outLayout' : 'api.tcp.inLayout')}>
      <select value={c[key]} onChange={(e) => edit({ [key]: e.target.value })}>
        <option value="">{t('api.tcp.none')}</option>
        {c[key] && !layouts.some((l) => l.name === c[key]) && <option>{c[key]}</option>}
        {layouts.map((l) => (
          <option key={l.name}>{l.name}</option>
        ))}
      </select>
    </Setting>
  );
  function changeFrame(kind: Frame['kind']) {
    frameDrafts.set(f.kind, f);
    edit({ framing: frameDrafts.get(kind) ?? initialFrame[kind] });
  }
  function changeFormat(format: 'ascii' | 'be' | 'le') {
    if (f.kind !== 'length') return;
    frameDrafts.set(f.format, f);
    const prior = frameDrafts.get(format);
    const width = prior?.kind === 'length' ? prior.width : f.width;
    edit({ framing: { ...f, format, width: headerWidths[format].includes(width) ? width : 2 } });
  }
  return (
    <fieldset className="tcp-connection-settings" disabled={disabled}>
      <section aria-label={t('api.tcp.connectionGroup')}>
        <h3>{t('api.tcp.connectionGroup')}</h3>
        <div className="setting-rows">
          <Setting label={t('api.tcp.timeout')}>
            <NumericSetting
              value={c.timeoutMs}
              max={600000}
              edit={(timeoutMs) => edit({ timeoutMs })}
            />
          </Setting>
          <Setting label="TLS">
            <input
              className="switch"
              type="checkbox"
              checked={c.tls}
              onChange={(e) => edit({ tls: e.target.checked })}
            />
          </Setting>
          <Setting label={t('api.tcp.perMessage')}>
            <input
              className="switch"
              type="checkbox"
              checked={c.perMessage}
              onChange={(e) => edit({ perMessage: e.target.checked })}
            />
          </Setting>
        </div>
      </section>
      <section aria-label={t('api.tcp.messageGroup')}>
        <h3>{t('api.tcp.messageGroup')}</h3>
        <div className="setting-rows">
          <Setting label={t('api.tcp.encoding')}>
            <select
              value={c.encoding}
              onChange={(e) => edit({ encoding: e.target.value as Config['encoding'] })}
            >
              {Object.entries({
                utf8: 'UTF-8',
                ascii: 'ASCII',
                eucKr: 'EUC-KR',
                cp949: 'CP949',
              }).map(([value, title]) => (
                <option value={value} key={value}>
                  {title}
                </option>
              ))}
            </select>
          </Setting>
          <Setting label={t('api.tcp.frame')}>
            <select value={f.kind} onChange={(e) => changeFrame(e.target.value as Frame['kind'])}>
              {(['raw', 'delimiter', 'fixed', 'length'] as const).map((kind) => (
                <option key={kind} value={kind}>
                  {t(`api.tcp.${kind}`)}
                </option>
              ))}
            </select>
          </Setting>
          {f.kind === 'delimiter' && (
            <Setting label={t('api.tcp.delimiterHex')}>
              <input
                className="tcp-hex-input"
                spellCheck={false}
                value={f.hex}
                onChange={(e) => edit({ framing: { ...f, hex: e.target.value } })}
              />
            </Setting>
          )}
          {f.kind === 'fixed' && (
            <Setting label={t('api.tcp.bytes')}>
              <NumericSetting
                value={f.width}
                max={1048576}
                edit={(width) => edit({ framing: { ...f, width } })}
              />
            </Setting>
          )}
          {f.kind === 'length' && (
            <>
              <Setting label={t('api.tcp.headerFormat')}>
                <select
                  value={f.format}
                  onChange={(e) => changeFormat(e.target.value as typeof f.format)}
                >
                  <option value="be">Big-endian</option>
                  <option value="le">Little-endian</option>
                  <option value="ascii">ASCII</option>
                </select>
              </Setting>
              <Setting label={t('api.tcp.bytes')}>
                <select
                  value={f.width}
                  onChange={(e) => edit({ framing: { ...f, width: Number(e.target.value) } })}
                >
                  {headerWidths[f.format].map((width) => (
                    <option key={width} value={width}>
                      {width}
                    </option>
                  ))}
                </select>
              </Setting>
              <Setting label={t('api.tcp.includes')}>
                <input
                  className="switch"
                  type="checkbox"
                  checked={f.includesHeader}
                  onChange={(e) => edit({ framing: { ...f, includesHeader: e.target.checked } })}
                />
              </Setting>
            </>
          )}
        </div>
      </section>
      <section aria-label={t('api.tcp.recordGroup')}>
        <header>
          <h3>{t('api.tcp.recordGroup')}</h3>
          <button type="button" onClick={editLayouts}>
            {t('api.tcp.layouts')}
          </button>
        </header>
        <div className="setting-rows">
          {layoutField('sendLayout')}
          {layoutField('receiveLayout')}
          <Setting label={t('api.tcp.correlation')}>
            <input
              value={c.correlation}
              placeholder={t('api.tcp.requestOrder')}
              onChange={(e) => edit({ correlation: e.target.value })}
            />
          </Setting>
        </div>
      </section>
    </fieldset>
  );
}
