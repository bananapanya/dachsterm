import { useRef, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { tr } from '../../lib/i18n';

export function FileListTools({
  filter,
  setFilter,
  sort,
  setSort,
  reversible = false,
  children,
}: {
  filter: string;
  setFilter: (value: string) => void;
  sort: string;
  setSort: (value: string) => void;
  reversible?: boolean;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="file-tools">
      <div className="file-actions" role="group" aria-label={tr('sftp.filePanel.fileOperation')}>
        {children}
      </div>
      <div className="file-filter">
        <div className="file-filter-field">
          <Icon name="search" size={14} />
          <input
            ref={input}
            aria-label={tr('sftp.filePanel.searchByFilename')}
            placeholder={tr('sftp.filePanel.findFile')}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          {filter && (
            <button
              className="file-clear-filter"
              aria-label={tr('sftp.filePanel.clearFilter')}
              title={tr('sftp.filePanel.clearFilter')}
              onClick={() => {
                setFilter('');
                input.current?.focus();
              }}
            >
              <Icon name="close" size={12} />
            </button>
          )}
        </div>
        <select
          aria-label={tr('sftp.filePanel.sortFiles')}
          value={sort}
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="name">{tr('sftp.filePanel.byName')}</option>
          <option value="date">{tr('sftp.filePanel.byLastModified')}</option>
          <option value="size">{tr('sftp.filePanel.byFileSize')}</option>
          {reversible && (
            <>
              <option value="name-reverse">{tr('sftp.filePanel.byNameReverse')}</option>
              <option value="date-reverse">{tr('sftp.filePanel.byOldest')}</option>
              <option value="size-reverse">{tr('sftp.filePanel.bySmallest')}</option>
            </>
          )}
        </select>
      </div>
    </div>
  );
}

export function FileOptions({
  hidden,
  setHidden,
  children,
}: {
  hidden: boolean;
  setHidden: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="file-options">
      {children}
      <label>
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        {tr('sftp.filePanel.hideFile')}
      </label>
    </div>
  );
}
