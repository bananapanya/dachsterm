import { useEffect, useState } from 'react';
import { forgetReplay } from './historyReplay';
import { useLocale, useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { OpenApiRequest, OpenCollection } from './model';
import { Icon } from '../../../components/Icon';
import type { RequestData } from '../request/model';
import { storeDefaultRequest, storeRequest } from './requestFolder';
import SaveDraftDialog from './SaveDraftDialog';
import { FolderDropTargets } from './FolderDropTargets';
import { RequestHistoryRow } from './RequestHistoryRow';
import { readHistory, type HistoryEntry } from './history';
import { requestSent } from '../variables/state';

export function RequestHistory({
  collections,
  open,
}: {
  collections: OpenCollection[];
  open: OpenApiRequest;
}) {
  const t = useTranslation(),
    locale = useLocale();
  const [saving, setSaving] = useState<{ root: string; document: RequestData } | null>(null);
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  async function remove(root: string, id: number) {
    try {
      await call('api_history_delete', { root, id });
      forgetReplay(root, id);
      setRevision((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    const sent = () => setRevision((n) => n + 1);
    window.addEventListener(requestSent, sent);
    return () => window.removeEventListener(requestSent, sent);
  }, []);
  useEffect(() => {
    let live = true;
    readHistory(['', ...collections.filter((c) => c.tree).map((c) => c.root)]).then((result) => {
      if (!live) return;
      setError(result.error);
      setEntries(result.entries);
    });
    return () => {
      live = false;
    };
  }, [collections, revision]);
  const query = search.trim().toLocaleLowerCase();
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'long' }),
    today = dates.format(new Date());
  const times = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
  const groups = new Map<string, HistoryEntry[]>();
  for (const entry of entries) {
    if (
      query &&
      ![entry.method, entry.url, entry.path, String(entry.status)].some((field) =>
        field.toLocaleLowerCase().includes(query),
      )
    )
      continue;
    const date = dates.format(entry.timestamp);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date)!.push(entry);
  }
  return (
    <div className="api-history">
      <label className="api-search">
        <Icon name="search" size={14} />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t('api.historySearch')}
          placeholder={t('api.historySearch')}
        />
      </label>
      {error && (
        <p role="alert" className="api-problem">
          {error}
        </p>
      )}
      <div className="api-history-list">
        {!groups.size && !error && (
          <p className="api-empty">{t(query ? 'api.noResults' : 'api.noHistory')}</p>
        )}
        {Array.from(groups, ([date, items]) => (
          <section key={date}>
            <h3>{date === today ? t('api.historyToday') : date}</h3>
            <ul>
              {items.map((entry) => (
                <RequestHistoryRow
                  key={JSON.stringify([entry.root, entry.id])}
                  entry={entry}
                  time={times.format(entry.timestamp)}
                  open={open}
                  save={(document) => setSaving({ root: entry.root, document })}
                  saveDefault={(document) =>
                    void storeDefaultRequest(document, entry.root).catch((e) =>
                      setError(errorText(e)),
                    )
                  }
                  archive={(folder, document) =>
                    void storeRequest(folder, document).catch((e) => setError(errorText(e)))
                  }
                  fail={setError}
                  remove={() => void remove(entry.root, entry.id)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <FolderDropTargets collections={collections} />
      {saving && (
        <SaveDraftDialog
          initialRoot={saving.root}
          document={saving.document}
          finish={() => setSaving(null)}
        />
      )}
    </div>
  );
}
