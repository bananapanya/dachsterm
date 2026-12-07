import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Library, Snippet } from '../features/terminal/snippets';
import { useHandoff, type HandoffPort } from '../lib/handoff';
import { useTranslation } from '../lib/i18n';
import { call, desktop } from '../lib/ipc';
import { appShortcut } from './appShortcuts';
import {
  inScope,
  paletteScopes,
  readQuery,
  readRecent,
  rememberRecent,
  searchPalette,
  type PaletteItem,
} from './paletteSearch';
import './palette.css';

/**
 * One line to find any action, connection, open tab, snippet or settings category, and run it with
 * Enter. A first letter (`>`, `@`, …) or a button under the line keeps to one kind of thing. Closing
 * gives focus back to where it was, unless the chosen item moves it.
 */
export function CommandPalette({
  items,
  findFiles,
  close,
}: {
  /** What can be run now, built again from the snippets once they are read. */
  items: (snippets: readonly Snippet[], handoff: HandoffPort) => PaletteItem[];
  /** Searching the focused tab's folder for the words typed, when the app can. */
  findFiles?: (mode: 'name' | 'content', text: string) => PaletteItem;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [snippets, setSnippets] = useState<readonly Snippet[]>([]);
  const [recent] = useState(readRecent);
  const handoff = useHandoff();
  const t = useTranslation();
  useLayoutEffect(() => {
    const element = dialog.current!;
    const previousFocus = document.activeElement;
    element.showModal();
    input.current?.focus();
    return () => {
      element.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    call<Library>('snippet_list').then(
      (library) => setSnippets(library.items),
      // The command window shows the error; here the snippets are only missing from the results.
      () => {},
    );
  }, []);
  const { scope, text } = readQuery(query);
  const sections =
    scope === 'name' || scope === 'content'
      ? searchPalette(findFiles ? [findFiles(scope, text)] : [], '', [], true)
      : searchPalette(
          items(snippets, handoff).filter((item) => inScope(item, scope)),
          text,
          recent,
          scope !== 'all',
        );
  // Words that may be a file's name can go on to the file search, after everything found here.
  const asFile = scope === 'all' && text ? findFiles?.('name', text) : undefined;
  if (asFile && !asFile.blocked)
    sections.push({ group: 'files', title: t('app.paletteSearch.scopeNames'), items: [asFile] });
  const found = sections.flatMap((section) => section.items);
  const current = Math.min(active, found.length - 1);
  const optionId = (index: number) => `${id}-option-${index}`;
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [current, query]);
  const pick = (item: PaletteItem | undefined) => {
    if (!item || item.blocked) return;
    rememberRecent(item.id, recent);
    close();
    item.run();
  };
  const move = (step: number) =>
    found.length && setActive((current + step + found.length) % found.length);
  // Where each section's options start in `found`, which the arrow keys move through.
  const starts = sections.map((_, i) =>
    sections.slice(0, i).reduce((count, section) => count + section.items.length, 0),
  );
  const choose = (prefix: string) => {
    setQuery(prefix + text);
    setActive(0);
    input.current?.focus();
  };
  return (
    <dialog
      ref={dialog}
      className="command-palette"
      aria-label={t('app.actionCatalog.commandPalette')}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onMouseDown={(event) => {
        // The backdrop belongs to the dialog element itself; the content covers the rest of it.
        if (event.target === dialog.current) close();
      }}
    >
      <input
        ref={input}
        className="palette-input"
        role="combobox"
        aria-label={t('app.commandPalette.search')}
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={current >= 0 ? optionId(current) : undefined}
        placeholder={t('app.commandPalette.placeholder')}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          // Enter that ends a Hangul syllable belongs to the input method, not to the list.
          if (event.nativeEvent.isComposing) return;
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step) {
            event.preventDefault();
            move(step);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            pick(found[current]);
          } else if (appShortcut(event.nativeEvent)?.name === 'palette') {
            // The key that opened it closes it.
            event.preventDefault();
            close();
          }
        }}
      />
      <div className="palette-scopes" role="toolbar" aria-label={t('app.commandPalette.scopes')}>
        {paletteScopes.map(({ id: name, prefix, label }) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === scope}
            onClick={() => choose(prefix)}
          >
            {prefix && <kbd aria-hidden="true">{prefix}</kbd>}
            {t(label)}
          </button>
        ))}
      </div>
      <div
        ref={list}
        id={`${id}-list`}
        className="palette-results"
        role="listbox"
        aria-label={t('app.commandPalette.results')}
      >
        {sections.map((section, s) => (
          <div
            key={`${section.group}-${s}`}
            role="group"
            aria-labelledby={`${id}-heading-${s}`}
            className="palette-section"
          >
            <div id={`${id}-heading-${s}`} className="palette-heading" role="presentation">
              {section.label ?? section.title}
            </div>
            {section.items.map((item, i) => {
              const at = starts[s] + i;
              return (
                <div
                  key={item.id}
                  id={optionId(at)}
                  role="option"
                  className="palette-option"
                  aria-selected={at === current}
                  aria-disabled={item.blocked ? true : undefined}
                  onMouseMove={() => at !== current && setActive(at)}
                  onClick={() => pick(item)}
                >
                  <span className="palette-title">{item.title}</span>
                  {(item.blocked || item.detail) && (
                    <span className="palette-detail">{item.blocked || item.detail}</span>
                  )}
                  {item.keys && <kbd>{item.keys}</kbd>}
                </div>
              );
            })}
          </div>
        ))}
        {!found.length && <p className="palette-empty">{t('app.commandPalette.noResults')}</p>}
      </div>
    </dialog>
  );
}
