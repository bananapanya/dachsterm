import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { ContextMenu, type MenuItem, type MenuRequest } from '../../components/ContextMenu';
import { useTranslation, type MessageKey } from '../../lib/i18n';
import type { Source } from '../../lib/source';
import { ContentResults, NameResults } from './SearchResults';
import {
  defaultOptions,
  ignoreNote,
  summaryText,
  type SearchHost,
  type SearchMode,
  type SearchOptions,
} from './searchState';
import { useFileSearch } from './useFileSearch';
import './search.css';

/** Where the tab searches: a connection or shell of this PC, and a folder of it. */
export type SearchPlace = {
  source: Source;
  root: string;
  /** The connection's or the shell's name. */
  name: string;
  host: SearchHost;
};

/** What a found file can be taken to. The app gives them, since they reach other features. */
export type HitActions = {
  /** `line` is the found line a content search's result opens at. */
  open(path: string, pinned: boolean, line?: number): void;
  /** Shows the file in the sidebar's file view. */
  reveal(path: string): void;
  /** Absent when the place has no terminal to type into. */
  insertPath?(path: string): void;
};

/** How long typing pauses before the words are searched. */
const typingPauseMs = 300;
/** Rows drawn at a time; a full result has 5,000. */
const rowStep = 1000;

const modes = [
  ['name', 'common.name'],
  ['content', 'search.content'],
] as const satisfies readonly (readonly [SearchMode, MessageKey])[];

function wordsLabel(mode: SearchMode, regex: boolean): { label: MessageKey; hint: MessageKey } {
  if (mode === 'name') return { label: 'search.nameLabel', hint: 'search.nameHint' };
  return { label: 'search.contentLabel', hint: regex ? 'search.regexHint' : 'search.textHint' };
}

/**
 * The search tab: a place, words and the files whose paths or contents hold them. A place handed
 * over from elsewhere only fills the tab; searching starts when the user gives the words, here or
 * in the app's search before the tab opened.
 */
export default function SearchTab({
  place,
  mode,
  chooseMode,
  folderBar,
  gone,
  actions,
  focusKey,
  given,
}: {
  place: SearchPlace;
  /** By name or by content. The app keeps it, since a handed over place can set it. */
  mode: SearchMode;
  chooseMode: (mode: SearchMode) => void;
  /** The folder to search in, as the file view's address bar. */
  folderBar: ReactNode;
  /** Why the place can no longer be searched, as when its tab was closed. */
  gone?: string;
  actions: HitActions;
  /** Changes when a place is handed over, which starts the tab afresh on it. */
  focusKey: number;
  /** The words the user gave with the place. */
  given?: string;
}) {
  const t = useTranslation();
  const search = useFileSearch(JSON.stringify([place.source, place.root, focusKey]));
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<SearchOptions>(defaultOptions);
  const [shown, setShown] = useState(rowStep);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** The search waiting for typing to pause, if any. */
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { state } = search;
  const startGiven = useEffectEvent(() => {
    if (!given) return;
    setQuery(given);
    run(given);
  });
  useEffect(() => {
    input.current?.focus();
    const started = setTimeout(startGiven);
    return () => clearTimeout(started);
  }, [focusKey]);
  useEffect(() => () => clearTimeout(typing.current), []);

  function run(words = query, chosen = options, how = mode) {
    clearTimeout(typing.current);
    typing.current = undefined;
    setMenu(null);
    setShown(rowStep);
    if (!words.trim() || gone) return search.reset();
    search.start({
      source: place.source,
      root: place.root,
      query: words,
      mode: how,
      options: chosen,
    });
  }
  function later(words: string) {
    clearTimeout(typing.current);
    typing.current = setTimeout(() => run(words), typingPauseMs);
  }
  /** Only a search already made, or about to be, follows a new choice; choosing starts nothing. */
  const searched = () => state.status !== 'idle' || typing.current !== undefined;
  function choose(change: Partial<SearchOptions>) {
    const next = { ...options, ...change };
    setOptions(next);
    if (searched()) run(query, next);
  }
  function switchMode(next: SearchMode) {
    if (next === mode) return;
    chooseMode(next);
    if (searched()) run(query, options, next);
  }

  const results = state.status === 'idle' ? null : state.results;
  const summary = summaryText(state, options, mode);
  const note = ignoreNote(place.host, mode, results?.tool);
  const words = wordsLabel(mode, options.regex);
  function rowMenu(path: string, at: { x: number; y: number }) {
    const items: MenuItem[] = [
      { label: t('search.reveal'), run: () => actions.reveal(path) },
      {
        label: t('search.copyPath'),
        // Nowhere to report a refused clipboard but the line above the results, which is busy.
        run: () => void navigator.clipboard.writeText(path).catch(() => {}),
      },
    ];
    const { insertPath } = actions;
    if (insertPath)
      items.push({ label: t('app.folderActions.insertPath'), run: () => insertPath(path) });
    setMenu({ at, items });
  }
  const list = {
    root: place.root,
    shown,
    more: () => setShown((n) => n + rowStep),
    open: actions.open,
    menu: rowMenu,
  };

  return (
    <section className="search-pane" aria-label={t('app.useSearchTab.title')}>
      <div className="search-place">
        <span className="search-place-name" title={place.name}>
          {place.name}
        </span>
        <div className="search-folder">{folderBar}</div>
      </div>
      <div className="search-row" role="search">
        <input
          ref={input}
          type="search"
          aria-label={t(words.label)}
          placeholder={t(words.hint)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={query}
          disabled={!!gone}
          onChange={(event) => {
            setQuery(event.target.value);
            if (!event.target.value.trim()) return run('');
            // A Hangul syllable still being composed is searched once it is done.
            if (!(event.nativeEvent as InputEvent).isComposing) later(event.target.value);
          }}
          onCompositionEnd={(event) => later(event.currentTarget.value)}
          onKeyDown={(event) => {
            // The key that ends a Hangul syllable belongs to the input method (keyCode 229).
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              run();
            }
          }}
        />
        <div className="search-mode" role="group" aria-label={t('search.mode')}>
          {modes.map(([value, text]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              disabled={!!gone}
              onClick={() => switchMode(value)}
            >
              {t(text)}
            </button>
          ))}
        </div>
        {state.status === 'running' && (
          <button type="button" onClick={search.stop}>
            {t('common.stop')}
          </button>
        )}
      </div>
      <details className="search-options">
        <summary>{t('search.options')}</summary>
        <div className="search-option-list">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={options.caseSensitive}
              onChange={(event) => choose({ caseSensitive: event.target.checked })}
            />
            {t('search.caseSensitive')}
          </label>
          {mode === 'content' && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={options.regex}
                onChange={(event) => choose({ regex: event.target.checked })}
              />
              {t('search.regex')}
            </label>
          )}
          <label className="checkbox">
            <input
              type="checkbox"
              checked={options.includeIgnored}
              onChange={(event) => choose({ includeIgnored: event.target.checked })}
            />
            {t('search.includeIgnored')}
          </label>
          {note && <p className="search-note">{note}</p>}
        </div>
      </details>
      {gone ? (
        <p className="search-summary" role="status">
          {gone}
        </p>
      ) : (
        summary && (
          <p
            className="search-summary"
            role={state.status === 'failed' ? 'alert' : 'status'}
            data-status={state.status}
          >
            {summary}
          </p>
        )
      )}
      {results &&
        (mode === 'content' ? (
          <ContentResults files={results.files} {...list} />
        ) : (
          <NameResults names={results.names} {...list} />
        ))}
      {menu && (
        <ContextMenu
          label={t('search.foundFiles')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </section>
  );
}
