import { useTranslation } from '../../../lib/i18n';
import type { Config, Frame, Layout, Mode, Rule } from './model';
export function TcpSettings({
  config: c,
  edit,
  layouts,
}: {
  config: Config;
  edit(v: Partial<Config>): void;
  layouts: Layout[];
}) {
  const t = useTranslation(),
    f = c.framing;
  const options = (key: 'sendLayout' | 'receiveLayout') => (
    <label>
      {t(key === 'sendLayout' ? 'api.tcp.outLayout' : 'api.tcp.inLayout')}
      <select value={c[key]} onChange={(e) => edit({ [key]: e.target.value })}>
        <option value="">{t('api.tcp.none')}</option>
        {layouts.map((l) => (
          <option key={l.name}>{l.name}</option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="tcp-settings">
      <label>
        {t('api.tcp.encoding')}
        <select
          value={c.encoding}
          onChange={(e) => edit({ encoding: e.target.value as Config['encoding'] })}
        >
          {(['utf8', 'ascii', 'eucKr', 'cp949'] as const).map((key, i) => (
            <option value={key} key={key}>
              {['UTF-8', 'ASCII', 'EUC-KR', 'CP949'][i]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('api.tcp.timeout')}
        <input
          type="number"
          min={1}
          max={600000}
          value={c.timeoutMs}
          onChange={(e) => edit({ timeoutMs: e.target.valueAsNumber })}
        />
      </label>
      <label>
        <input type="checkbox" checked={c.tls} onChange={(e) => edit({ tls: e.target.checked })} />{' '}
        TLS
      </label>
      <label>
        <input
          type="checkbox"
          checked={c.perMessage}
          onChange={(e) => edit({ perMessage: e.target.checked })}
        />
        {t('api.tcp.perMessage')}
      </label>
      <label>
        {t('api.tcp.frame')}
        <select
          value={f.kind}
          onChange={(e) => {
            const kind = e.target.value as Frame['kind'];
            edit({
              framing:
                kind === 'delimiter'
                  ? { kind, hex: '0a' }
                  : kind === 'fixed'
                    ? { kind, width: 16 }
                    : kind === 'length'
                      ? { kind, width: 2, format: 'be', includesHeader: false }
                      : { kind },
            });
          }}
        >
          {(['raw', 'delimiter', 'fixed', 'length'] as const).map((k) => (
            <option key={k} value={k}>
              {t(`api.tcp.${k}`)}
            </option>
          ))}
        </select>
      </label>
      {f.kind === 'delimiter' && (
        <label>
          {t('api.tcp.delimiterHex')}
          <input value={f.hex} onChange={(e) => edit({ framing: { ...f, hex: e.target.value } })} />
        </label>
      )}
      {(f.kind === 'fixed' || f.kind === 'length') && (
        <label>
          {t('api.tcp.bytes')}
          <input
            type="number"
            min={1}
            value={f.width}
            onChange={(e) => edit({ framing: { ...f, width: e.target.valueAsNumber } })}
          />
        </label>
      )}
      {f.kind === 'length' && (
        <>
          <label>
            {t('api.tcp.format')}
            <select
              value={f.format}
              onChange={(e) =>
                edit({ framing: { ...f, format: e.target.value as typeof f.format } })
              }
            >
              {['be', 'le', 'ascii'].map((k) => (
                <option key={k} value={k}>
                  {k.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={f.includesHeader}
              onChange={(e) => edit({ framing: { ...f, includesHeader: e.target.checked } })}
            />
            {t('api.tcp.includes')}
          </label>
        </>
      )}
      {options('sendLayout')}
      {options('receiveLayout')}
      <label>
        {t('api.tcp.correlation')}
        <input value={c.correlation} onChange={(e) => edit({ correlation: e.target.value })} />
      </label>
    </div>
  );
}
export function MockRules({ rules, edit }: { rules: Rule[]; edit(v: Rule[]): void }) {
  const t = useTranslation();
  const set = (i: number, v: Partial<Rule>) =>
    edit(rules.map((r, n) => (i === n ? { ...r, ...v } : r)));
  return (
    <div className="tcp-mock-rules">
      {rules.map((r, i) => (
        <div className="tcp-mock-rule" key={i}>
          <label>
            {t('api.tcp.condition')}
            <select
              value={r.kind}
              onChange={(e) => set(i, { kind: e.target.value as Rule['kind'] })}
            >
              {(['regex', 'hex', 'field'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`api.tcp.${k}`)}
                </option>
              ))}
            </select>
          </label>
          {r.kind === 'field' && (
            <label>
              {t('api.tcp.field')}
              <input value={r.field} onChange={(e) => set(i, { field: e.target.value })} />
            </label>
          )}
          <label>
            {t('api.tcp.pattern')}
            <input value={r.pattern} onChange={(e) => set(i, { pattern: e.target.value })} />
          </label>
          <label>
            {t('api.tcp.replyFormat')}
            <select
              value={r.mode}
              onChange={(e) => set(i, { mode: e.target.value as Mode, value: '' })}
            >
              {(['text', 'hex', 'layout'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`api.tcp.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('api.tcp.reply')}
            <input
              value={typeof r.value === 'string' ? r.value : JSON.stringify(r.value)}
              onChange={(e) => set(i, { value: e.target.value })}
            />
          </label>
          <button onClick={() => edit(rules.filter((_, n) => n !== i))}>
            {t('common.delete')}
          </button>
        </div>
      ))}
      <button
        onClick={() =>
          edit([...rules, { kind: 'regex', field: '', pattern: '.*', mode: 'text', value: '' }])
        }
      >
        {t('api.tcp.addRule')}
      </button>
    </div>
  );
}
