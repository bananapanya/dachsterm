import { useRef } from 'react';
import { Icon } from '../components/Icon';
import { useTranslation } from '../lib/i18n';
import { shortcutOf } from './actionCatalog';

export function ConnectionSearch({
  id,
  query,
  change,
}: {
  id: string;
  query: string;
  change: (value: string) => void;
}) {
  const t = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="sidebar-search">
      <Icon name="search" size={14} />
      <input
        id={id}
        ref={input}
        type="search"
        aria-label={t('tree.search')}
        placeholder={t('tree.searchHint', { shortcut: shortcutOf('connection.search') })}
        value={query}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (!query || e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            change('');
          } else if (e.key === 'ArrowDown' && query.trim()) {
            const first = document.querySelector<HTMLButtonElement>(
              '#session-sidebar .conn-tree .tree-section button',
            );
            if (first) {
              e.preventDefault();
              first.focus();
            }
          }
        }}
      />
      {query && (
        <button
          type="button"
          title={t('tree.clearSearch')}
          aria-label={t('tree.clearSearch')}
          onClick={() => {
            change('');
            input.current?.focus();
          }}
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
}
