import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { TrafficEntry } from './TrafficEntry';
import { exportMessages, type Entry, type Mode } from './model';

export function TcpTraffic({ items, onError }: { items: Entry[]; onError(message: string): void }) {
  const t = useTranslation();
  const [view, changeView] = useState<Mode>('text');
  const [page, changePage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(items.length / 100) - 1);
  const current = Math.min(page, lastPage);
  const end = items.length - current * 100;
  const rows = items.slice(Math.max(0, end - 100), end);
  async function save(format: 'text' | 'hex' | 'csv') {
    try {
      await call('api_tcp_export', { format, text: exportMessages(items, format) });
    } catch (e) {
      onError(errorText(e));
    }
  }
  return (
    <section className="tcp-traffic" aria-label={t('api.tcp.traffic')}>
      <header className="tcp-panel-heading">
        <h3>
          {t('api.tcp.traffic')} {items.length > 0 && <small>{items.length}</small>}
        </h3>
        {!!items.length && (
          <div className="tcp-traffic-actions">
            <select
              aria-label={t('api.tcp.view')}
              value={view}
              onChange={(e) => changeView(e.target.value as Mode)}
            >
              {(['text', 'hex', 'layout'] as const).map((v) => (
                <option value={v} key={v}>
                  {t(`api.tcp.${v}`)}
                </option>
              ))}
            </select>
            <select
              aria-label={t('api.tcp.export')}
              value=""
              onChange={(e) => void save(e.target.value as 'text' | 'hex' | 'csv')}
            >
              <option value="" disabled>
                {t('api.tcp.export')}
              </option>
              <option value="text">TXT</option>
              <option value="hex">HEX</option>
              <option value="csv">CSV</option>
            </select>
          </div>
        )}
      </header>
      <ol className="tcp-log" aria-label={t('api.tcp.messages')}>
        {!rows.length && <li className="tcp-empty">{t('api.tcp.emptyMessages')}</li>}
        {rows.map((e) => (
          <TrafficEntry key={e.seq} entry={e} view={view} onError={onError} />
        ))}
      </ol>
      {lastPage > 0 && (
        <div className="tcp-traffic-actions">
          <button disabled={current === lastPage} onClick={() => changePage(current + 1)}>
            {t('api.tcp.older')}
          </button>
          <span>
            {current + 1} / {lastPage + 1}
          </span>
          <button disabled={current === 0} onClick={() => changePage(current - 1)}>
            {t('api.tcp.newer')}
          </button>
        </div>
      )}
    </section>
  );
}
