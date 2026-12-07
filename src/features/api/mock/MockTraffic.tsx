import { useState } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuRequest,
} from '../../../components/ContextMenu';
import { Dialog } from '../../../components/Dialog';
import { useLocale, useTranslation } from '../../../lib/i18n';
import type { MockEvent, Traffic } from './model';

export function MockTraffic({
  traffic,
  makeRule,
  makeDraft,
}: {
  traffic: Traffic | null;
  makeRule: (event: MockEvent) => void;
  makeDraft: (event: MockEvent) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<MockEvent | null>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const entries = traffic?.log ?? [];
  const search = query.toLowerCase().trim();
  const matches = entries.filter((e) =>
    [e.method, e.path, String(e.status)].some((s) => s.toLowerCase().includes(search)),
  );
  const actions = (entry: MockEvent) => [
    {
      label: t('api.mock.ruleFromLog'),
      run: () => {
        setDetail(null);
        makeRule(entry);
      },
    },
    {
      label: t('api.mock.draftFromLog'),
      run: () => {
        setDetail(null);
        makeDraft(entry);
      },
    },
  ];
  return (
    <div className="api-mock-log">
      {!!entries.length && (
        <label>
          {t('api.mock.findLog')}
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      )}
      {!matches.length ? (
        <p>{t(entries.length ? 'api.noResults' : 'api.mock.empty')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t('api.mock.receivedAt')}</th>
              <th>{t('api.request.request')}</th>
              <th>{t('api.mock.status')}</th>
              <th>{t('api.mock.rule')}</th>
              <th>{t('api.check.time')}</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((entry, i) => (
              <tr
                key={i}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ at: { x: e.clientX, y: e.clientY }, items: actions(entry) });
                }}
              >
                <td title={entry.time}>{new Date(entry.time).toLocaleTimeString(locale)}</td>
                <td>
                  <button
                    onClick={() => setDetail(entry)}
                    onKeyDown={(e) => {
                      if (!isMenuKey(e)) return;
                      e.preventDefault();
                      setMenu({ at: anchorBelow(e.currentTarget), items: actions(entry) });
                    }}
                  >
                    {entry.method} {entry.path}
                  </button>
                </td>
                <td>{entry.status}</td>
                <td>
                  {entry.upstream
                    ? t('api.mock.forwarded')
                    : entry.route != null && entry.rule != null
                      ? entry.route + 1 + ' / ' + (entry.rule + 1)
                      : '—'}
                </td>
                <td>{entry.elapsedMs} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {menu && <ContextMenu {...menu} label={t('api.mock.log')} close={() => setMenu(null)} />}
      {detail && (
        <Dialog portal title={detail.method + ' ' + detail.path} close={() => setDetail(null)}>
          <p>
            HTTP {detail.status} · {detail.elapsedMs} ms
          </p>
          {!!Object.keys(detail.requestHeaders).length && (
            <>
              <h3>{t('api.response.headers')}</h3>
              <pre>
                {Object.entries(detail.requestHeaders)
                  .map(([k, v]) => k + ': ' + v)
                  .join('\n')}
              </pre>
            </>
          )}
          {detail.requestBody && (
            <>
              <h3>{t('api.request.request')}</h3>
              <pre>{detail.requestBody}</pre>
            </>
          )}
          {detail.responseBody && (
            <>
              <h3>{t('api.response')}</h3>
              <pre>{detail.responseBody}</pre>
            </>
          )}
          <div className="form-actions">
            {actions(detail).map((a) => (
              <button key={a.label} onClick={a.run}>
                {a.label}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}
