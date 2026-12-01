import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ContextMenu, type MenuItem, type MenuRequest } from '../../components/ContextMenu';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import type { Source } from '../../lib/source';
import {
  defaultOptions,
  ignoreNote,
  shownParts,
  summaryText,
  type SearchHost,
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
  open(path: string, pinned: boolean): void;
  /** Shows the file in the sidebar's file view. */
  reveal(path: string): void;
  /** Absent when the place has no terminal to type into. */
  insertPath?(path: string): void;
};

/** How long typing pauses before the words are searched. */
const typingPauseMs = 300;
/** Rows drawn at a time; a full result has 5,000. */
const rowStep = 1000;

/**
 * The search tab (FX.4): a place, words and the files whose paths hold them. A place handed over
 * from elsewhere only fills the tab; searching starts when the user gives the words.
 */
export default function SearchTab({
  place,
  folderBar,
  gone,
  actions,
  focusKey,
}: {
  place: SearchPlace;
  /** The folder to search in, as the file view's address bar. */
  folderBar: ReactNode;
  /** Why the place can no longer be searched, as when its tab was closed. */
  gone?: string;
  actions: HitActions;
  /** Changes when a place is handed over, which gives the words field the focus. */
  focusKey: number;
}) {
  const search = useFileSearch(JSON.stringify([place.source, place.root]));
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<SearchOptions>(defaultOptions);
  const [shown, setShown] = useState(rowStep);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { state } = search;
  useEffect(() => {
    input.current?.focus();
  }, [focusKey]);
  useEffect(() => () => clearTimeout(typing.current), []);

  function run(words = query, chosen = options) {
    clearTimeout(typing.current);
    setMenu(null);
    setShown(rowStep);
    if (!words.trim() || gone) return search.reset();
    search.start({
      source: place.source,
      root: place.root,
      query: words,
      mode: 'name',
      options: chosen,
    });
  }
  function later(words: string) {
    clearTimeout(typing.current);
    typing.current = setTimeout(() => run(words), typingPauseMs);
  }
  function choose(change: Partial<SearchOptions>) {
    const next = { ...options, ...change };
    setOptions(next);
    // Only a search already made follows the new options; choosing one starts nothing.
    if (state.status !== 'idle') run(query, next);
  }

  const names = state.status === 'idle' ? [] : state.results.names;
  const summary = summaryText(state, options);
  const note = ignoreNote(place.host, 'name');
  function rowMenu(path: string, at: { x: number; y: number }) {
    const items: MenuItem[] = [
      { label: '폴더에서 보기', run: () => actions.reveal(path) },
      {
        label: '경로 복사',
        // Nowhere to report a refused clipboard but the line above the results, which is busy.
        run: () => void navigator.clipboard.writeText(path).catch(() => {}),
      },
    ];
    const { insertPath } = actions;
    if (insertPath) items.push({ label: '터미널에 경로 넣기', run: () => insertPath(path) });
    setMenu({ at, items });
  }

  return (
    <section className="search-pane" aria-label="찾기">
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
          aria-label="찾을 파일 이름"
          placeholder="파일 이름의 낱말, 여럿은 공백으로 나눕니다"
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
        {state.status === 'running' && (
          <button type="button" onClick={search.stop}>
            중지
          </button>
        )}
      </div>
      <details className="search-options">
        <summary>옵션</summary>
        <div className="search-option-list">
          <label>
            <input
              type="checkbox"
              checked={options.caseSensitive}
              onChange={(event) => choose({ caseSensitive: event.target.checked })}
            />
            대소문자 구분
          </label>
          <label>
            <input
              type="checkbox"
              checked={options.includeIgnored}
              onChange={(event) => choose({ includeIgnored: event.target.checked })}
            />
            숨김·무시된 파일 포함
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
      {names.length > 0 && (
        <ul className="search-results" aria-label="찾은 파일">
          {names.slice(0, shown).map((hit) => {
            const { folder, name } = shownParts(place.root, hit.path);
            return (
              <li key={hit.path}>
                <button
                  type="button"
                  className="search-hit"
                  title={hit.path}
                  data-path={hit.path}
                  onClick={() => actions.open(hit.path, false)}
                  onDoubleClick={() => actions.open(hit.path, true)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    rowMenu(hit.path, { x: event.clientX, y: event.clientY });
                  }}
                >
                  <FileTypeIcon name={name} />
                  <span className="search-hit-name">{name}</span>
                  <span className="search-hit-folder">{folder}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {names.length > shown && (
        <button type="button" className="search-more" onClick={() => setShown((n) => n + rowStep)}>
          나머지 {(names.length - shown).toLocaleString('ko-KR')}개 중 더 보기
        </button>
      )}
      {menu && (
        <ContextMenu
          label="찾은 파일"
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </section>
  );
}
