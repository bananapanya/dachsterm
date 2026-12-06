import { useEffect, useState } from 'react';
import { useLocale, useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { OpenApiRequest, OpenCollection } from './model';

type HistoryEntry = {
  path: string;
  method: string;
  url: string;
  status: number;
  elapsedMs: number;
  timestamp: number;
};
export function RequestHistory({
  collections,
  open,
}: {
  collections: OpenCollection[];
  open: OpenApiRequest;
}) {
  const t = useTranslation(),
    locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState<(HistoryEntry & { root: string })[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    if (expanded)
      Promise.all(
        collections
          .filter((c) => c.tree)
          .map(async ({ root }) =>
            (await call<HistoryEntry[]>('api_history', { root })).map((entry) => ({
              ...entry,
              root,
            })),
          ),
      ).then(
        (results) => {
          if (live) {
            setError('');
            setEntries(results.flat().sort((a, b) => b.timestamp - a.timestamp));
          }
        },
        (e) => {
          if (live) setError(errorText(e));
        },
      );
    return () => {
      live = false;
    };
  }, [collections, expanded]);
  return (
    <details
      className="api-history"
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>{t('api.history')}</summary>
      {error && <p role="alert">{error}</p>}
      {expanded &&
        (!entries.length ? (
          <p>{t('api.noHistory')}</p>
        ) : (
          <ul>
            {entries.map((entry, i) => (
              <li key={i}>
                <button
                  title={entry.url}
                  onClick={() =>
                    open({
                      ...entry,
                      name: entry.path
                        .split('/')
                        .pop()!
                        .replace(/\.req\.json$/, ''),
                    })
                  }
                >
                  <time>
                    {new Date(entry.timestamp).toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>{' '}
                  {entry.status} {entry.method} {entry.url} · {Math.round(entry.elapsedMs)} ms
                </button>
              </li>
            ))}
          </ul>
        ))}
    </details>
  );
}
