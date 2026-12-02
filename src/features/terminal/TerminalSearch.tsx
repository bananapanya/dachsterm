import { tr } from '../../lib/i18n';
import { useState } from 'react';
import type { TerminalSession } from './session';

/** Search box over the terminal, opened from the tab menu or Ctrl/Cmd+Shift+F. */
export function TerminalSearch({ session }: { session: TerminalSession }) {
  const [query, setQuery] = useState('');
  const close = () => {
    session.search.clearDecorations();
    session.view.set({ search: false });
    session.terminal.focus();
  };
  return (
    <div
      className="terminal-search"
      role="search"
      aria-label={tr('terminal.terminalSearch.searchTerminalOutput')}
    >
      <input
        aria-label={tr('terminal.terminalSearch.searchTerminal')}
        placeholder={tr('terminal.terminalSearch.searchTerminal')}
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (e.shiftKey) session.search.findPrevious(query);
            else session.search.findNext(query);
          }
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
        }}
      />
      <button
        disabled={!query}
        title={tr('terminal.terminalSearch.previousSearchResultShiftEnter')}
        onClick={() => session.search.findPrevious(query)}
        aria-label={tr('terminal.terminalSearch.previousSearchResult')}
      >
        ↑
      </button>
      <button
        disabled={!query}
        title={tr('terminal.terminalSearch.nextSearchResultEnter')}
        onClick={() => session.search.findNext(query)}
        aria-label={tr('terminal.terminalSearch.nextSearchResult')}
      >
        ↓
      </button>
      <button
        title={tr('terminal.terminalSearch.closeEsc')}
        aria-label={tr('terminal.terminalSearch.closeSearch')}
        onClick={close}
      >
        ×
      </button>
    </div>
  );
}
