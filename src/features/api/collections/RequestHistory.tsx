import { useEffect, useState } from 'react';
import { useLocale, useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { OpenApiRequest, OpenCollection } from './model';
import { Icon } from '../../../components/Icon';
import type { RequestData } from '../request/model';
import { dragRequest } from './requestFolderDrag';
import { storeRequest } from './requestFolder';
import SaveDraftDialog from './SaveDraftDialog';

type HistoryEntry = {
  id: number;
  path: string;
  origin?: string;
  method: string;
  url: string;
  status: number;
  elapsedMs: number;
  timestamp: number;
};
export function RequestHistory({
  collections,
  open,
  full = false,
}: {
  collections: OpenCollection[];
  open: OpenApiRequest;
  full?: boolean;
}) {
  const t = useTranslation(),
    locale = useLocale();
  const [expanded, setExpanded] = useState(true);
  const [saving, setSaving] = useState<{ root: string; document: RequestData } | null>(null);
  const [entries, setEntries] = useState<(HistoryEntry & { root: string })[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  async function remove(root: string, id: number) {
    try {
      await call('api_history_delete', { root, id });
      setRevision((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    let live = true;
    if (expanded)
      Promise.allSettled(
        ['', ...collections.filter((c) => c.tree).map((c) => c.root)].map(async (root) =>
          (await call<HistoryEntry[]>('api_history', { root })).map((entry) => ({
            ...entry,
            root,
          })),
        ),
      ).then((results) => {
        if (!live) return;
        const failure = results.find((r) => r.status === 'rejected');
        setError(failure ? errorText(failure.reason) : '');
        setEntries(
          results
            .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, 500),
        );
      });
    return () => {
      live = false;
    };
  }, [collections, expanded, revision]);
  const query = search.trim().toLocaleLowerCase();
  const visible = full
    ? entries.filter((entry) =>
        [entry.method, entry.url, entry.path, String(entry.status)].some((field) =>
          field.toLocaleLowerCase().includes(query),
        ),
      )
    : entries.slice(0, 5);
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'long' });
  const today = dates.format(new Date());
  const groups = new Map<string, typeof entries>();
  for (const entry of visible) {
    const date = full ? dates.format(entry.timestamp) : '';
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date)!.push(entry);
  }
  return (
    <details
      className={full ? 'api-history api-history-full' : 'api-history'}
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>{t('api.history')}</summary>
      {error && <p role="alert">{error}</p>}
      {full && (
        <label className="api-search">
          <Icon name="search" size={14} />
          <input
            type="search"
            value={search}
            placeholder={t('api.historySearch')}
            aria-label={t('api.historySearch')}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      )}
      {expanded &&
        (!visible.length ? (
          <p>{t(query ? 'api.noResults' : 'api.noHistory')}</p>
        ) : (
          Array.from(groups, ([date, items]) => (
            <section key={date}>
              {date && <h3>{date === today ? t('api.historyToday') : date}</h3>}
              <ul>
                {items.map((entry) => {
                  const document: RequestData = {
                    name: t('api.historyRequestName', { method: entry.method }),
                    method: entry.method,
                    url: entry.url === '••••' ? '' : entry.url,
                    settings: { origin: entry.origin ?? 'local' },
                  };
                  return (
                    <li key={JSON.stringify([entry.root, entry.id])}>
                      <button
                        className="api-history-entry"
                        title={entry.url + ' · ' + t('api.dragToFolder')}
                        onPointerDown={(event) =>
                          dragRequest(event, (folder) => {
                            void storeRequest(folder, document).catch((e) =>
                              setError(errorText(e)),
                            );
                          })
                        }
                        onClick={() =>
                          entry.path
                            ? open({
                                ...entry,
                                name: entry.path
                                  .split('/')
                                  .pop()!
                                  .replace(/\.req\.json$/, ''),
                              })
                            : open({
                                root: entry.root,
                                path: '',
                                name: t('api.newDraft'),
                                method: entry.method,
                                initial: document,
                              })
                        }
                      >
                        <span className="api-history-meta">
                          <span className="api-method" data-method={entry.method}>
                            {entry.method}
                          </span>
                          <strong>{entry.status || t('api.historyFailed')}</strong>
                          <span>{Math.round(entry.elapsedMs)} ms</span>
                          <time>
                            {new Date(entry.timestamp).toLocaleTimeString(locale, {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </time>
                        </span>
                        <span className="api-history-url">{entry.url}</span>
                      </button>
                      <button
                        type="button"
                        className="api-history-save"
                        aria-label={t('api.saveToFolder')}
                        title={t('api.saveToFolder')}
                        onClick={() => setSaving({ root: entry.root, document })}
                      >
                        <Icon name="folderPlus" size={14} />
                      </button>
                      <button
                        type="button"
                        className="api-history-save"
                        aria-label={t('api.deleteHistoryEntry')}
                        title={t('api.deleteHistoryEntry')}
                        onClick={() => void remove(entry.root, entry.id)}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        ))}
      {saving && (
        <SaveDraftDialog
          initialRoot={saving.root}
          document={saving.document}
          finish={() => setSaving(null)}
        />
      )}
    </details>
  );
}
