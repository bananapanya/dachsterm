import { useEffect, useId, useMemo, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useLocale, useTranslation } from '../../../lib/i18n';
import { errorText } from '../../../lib/ipc';
import { readHistory } from '../collections/history';
import { historyLocation } from '../collections/historyReplay';
import {
  folderName,
  parentOf,
  rowKey,
  type ApiRequestLocation,
  type OpenCollection,
} from '../collections/model';
import { readCollections } from '../collections/useCollections';
import { requests } from '../runner/model';
import { requestSent } from '../variables/state';
import './measurementSources.css';

type Source = 'collections' | 'history';
type Candidate = { key: string; title: string; detail: string; location: ApiRequestLocation };
export function MeasurementSourcePicker({
  root = '',
  onSelect,
  disabled = false,
}: {
  root?: string;
  onSelect: (location: ApiRequestLocation) => void;
  disabled?: boolean;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const prefix = useId();
  const [source, setSource] = useState<Source>(root ? 'collections' : 'history');
  const [scope, setScope] = useState(root);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const [selected, setSelected] = useState('');
  const [focused, setFocused] = useState('');
  const [collections, setCollections] = useState<OpenCollection[] | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [loadedHistory, setHistory] = useState<{
    scope: string;
    collections: OpenCollection[];
    result: Awaited<ReturnType<typeof readHistory>>;
  } | null>(null);
  const history =
    loadedHistory?.scope === scope && loadedHistory.collections === collections
      ? loadedHistory.result
      : null;
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener('dachsterm-api-changed', refresh);
    window.addEventListener(requestSent, refresh);
    return () => {
      window.removeEventListener('dachsterm-api-changed', refresh);
      window.removeEventListener(requestSent, refresh);
    };
  }, []);
  useEffect(() => {
    let alive = true;
    readCollections().then(
      (items) => {
        if (alive) {
          setCollections(items);
          setCatalogError('');
        }
      },
      (failure) => {
        if (alive) {
          setCollections([]);
          setCatalogError(errorText(failure));
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [revision]);
  useEffect(() => {
    if (!collections || source !== 'history') return;
    let alive = true;
    const scopes = scope ? [scope] : ['', ...collections.map((c) => c.root)];
    readHistory(scopes).then((result) => {
      if (alive) setHistory({ scope, collections, result });
    });
    return () => {
      alive = false;
    };
  }, [collections, scope, source]);

  const candidates = useMemo((): Candidate[] => {
    if (source === 'history') {
      const date = new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      return (history?.entries ?? [])
        .filter((e) => e.method !== 'TCP')
        .map((entry) => {
          return {
            key: 'history:' + entry.id,
            title: entry.url,
            detail: date.format(entry.timestamp) + ' · ' + (entry.status || t('api.historyFailed')),
            location: historyLocation(entry),
          };
        });
    }
    return (collections ?? []).flatMap(({ root, tree }) =>
      !tree || (scope && scope !== root)
        ? []
        : requests(tree.items, '')
            .filter((row) => row.method && row.method !== 'TCP')
            .map(({ path, method, name }) => ({
              key: rowKey(root, path),
              title: name,
              detail: [tree.name, parentOf(path)].filter(Boolean).join(' / '),
              location: { root, path, method, name },
            })),
    );
  }, [collections, source, history, scope, locale, t]);
  const needle = query.trim().toLocaleLowerCase();
  const matches = candidates.filter(({ title, detail, location }) =>
    [title, detail, location.path, location.method].some((s) =>
      s?.toLocaleLowerCase().includes(needle),
    ),
  );
  const shown = matches.slice(0, limit);
  const tabStop = shown.some(({ key }) => key === focused) ? focused : shown[0]?.key;
  const error =
    catalogError ||
    (source === 'history'
      ? history?.error
      : collections?.find((c) => (!scope || c.root === scope) && c.error)?.error);
  const loading = !collections || (source === 'history' && !history);
  function switchSource(next: Source) {
    setSource(next);
    setLimit(50);
  }
  const sources = ['history', 'collections'] as const;
  return (
    <aside className="api-measure-sources" aria-label={t('api.measure.sourceTitle')}>
      <div className="api-measure-source-heading">
        <h3>{t('api.measure.sourceTitle')}</h3>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('common.refresh')}
          title={t('common.refresh')}
          onClick={() => setRevision((n) => n + 1)}
        >
          <Icon name="refresh" size={14} />
        </button>
      </div>
      <div
        className="api-measure-source-tabs"
        role="tablist"
        aria-label={t('api.measure.sourceKind')}
      >
        {sources.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={prefix + key}
            aria-controls={prefix + '-panel'}
            aria-selected={source === key}
            tabIndex={source === key ? 0 : -1}
            onClick={() => switchSource(key)}
            onKeyDown={(event) => {
              let next: Source;
              if (event.key === 'Home') next = sources[0];
              else if (event.key === 'End') next = sources[1];
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                next = key === 'history' ? 'collections' : 'history';
              else return;
              event.preventDefault();
              event.stopPropagation();
              switchSource(next);
              document.getElementById(prefix + next)?.focus();
            }}
          >
            {t(key === 'history' ? 'api.history' : 'api.collections')}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={prefix + '-panel'}
        aria-labelledby={prefix + source}
        className="api-measure-source-panel"
      >
        {!!collections?.length && (
          <select
            aria-label={t('api.measure.sourceScope')}
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setLimit(50);
            }}
          >
            <option value="">{t('api.measure.allCollections')}</option>
            {collections.map((c) => (
              <option key={c.root} value={c.root}>
                {c.tree?.name ?? folderName(c.root)}
              </option>
            ))}
          </select>
        )}
        <label className="api-measure-source-search">
          <Icon name="search" size={14} />
          <input
            type="search"
            aria-label={t('api.search')}
            placeholder={t('api.search')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(50);
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        {loading && <p role="status">{t('api.measure.loadingSources')}</p>}
        {!loading && !error && !matches.length && (
          <p role="status">
            {t(
              needle
                ? 'api.noResults'
                : source === 'history'
                  ? 'api.noHistory'
                  : 'api.measure.emptyCollection',
            )}
          </p>
        )}
        {shown.length > 0 && (
          <ul
            className="api-measure-source-list"
            onKeyDown={(event) => {
              const buttons = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
              );
              const index = buttons.indexOf(event.target as HTMLButtonElement);
              if (index < 0) return;
              const position = {
                ArrowDown: index + 1,
                ArrowUp: index - 1,
                Home: 0,
                End: buttons.length - 1,
              }[event.key];
              if (position === undefined) return;
              event.preventDefault();
              event.stopPropagation();
              buttons[Math.max(0, Math.min(position, buttons.length - 1))].focus();
            }}
          >
            {shown.map(({ key, title, detail, location }) => (
              <li key={key}>
                <button
                  type="button"
                  disabled={disabled}
                  title={title + ' · ' + detail}
                  aria-pressed={selected === key}
                  tabIndex={tabStop === key ? 0 : -1}
                  onFocus={() => setFocused(key)}
                  onClick={() => {
                    setSelected(key);
                    onSelect(location);
                  }}
                >
                  <span className="api-method" data-method={location.method}>
                    {location.method}
                  </span>
                  <span className="api-measure-source-text">
                    <strong>{title}</strong>
                    <small>{detail}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {matches.length > limit && (
          <button type="button" className="api-source-more" onClick={() => setLimit((n) => n + 50)}>
            {t('api.measure.moreSources')}
          </button>
        )}
      </div>
    </aside>
  );
}
