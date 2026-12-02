import { useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuItem,
  type MenuRequest,
} from '../../../components/ContextMenu';
import { FileTypeIcon } from '../../../components/FileTypeIcon';
import { Icon } from '../../../components/Icon';
import { formatBytes } from '../../../lib/formatBytes';
import { tr, type MessageKey } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { Source } from '../../../lib/source';
import { Notice } from '../FileViews';
import { FileTabBar } from '../TextDocument';
import { ArchiveEntryView } from './ArchiveEntry';
import { useArchiveListing } from './archiveListing';
import {
  blockedReason,
  buildTree,
  containerLabel,
  countLabel,
  formatModified,
  openAtFirst,
  ROW_STEP,
  visibleRows,
  type ArchiveListing,
  type ArchiveNode,
  type ArchiveRow,
} from './archiveModel';
import './archive.css';

type Message = { text: string; failed: boolean };
type Shared = {
  id: string;
  source: Source;
  path: string;
  /** Buttons for the right end of the bar, as the other previews have. */
  actions?: ReactNode;
};

const blockedTag: Partial<Record<ArchiveNode['kind'], MessageKey>> = {
  unsafe: 'editor.archiveView.cannotOpen',
  link: 'editor.archiveView.link',
  special: 'editor.archiveView.special',
};

function Row({
  row,
  selected,
  localTimes,
  activate,
  menu,
  onKey,
}: {
  row: ArchiveRow;
  selected: boolean;
  localTimes: boolean;
  activate: () => void;
  menu: (event: MouseEvent) => void;
  onKey: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const { node, depth, expanded } = row;
  const folder = node.kind === 'directory';
  const tag = blockedTag[node.kind];
  return (
    <div
      role="treeitem"
      className="archive-row"
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={folder ? expanded : undefined}
      data-entry={node.key}
      data-kind={node.kind}
      tabIndex={selected ? 0 : -1}
      title={blockedReason(node.kind) ?? node.label}
      style={{ '--archive-depth': depth } as React.CSSProperties}
      onClick={activate}
      onContextMenu={menu}
      onKeyDown={onKey}
    >
      <span className={`archive-toggle${expanded ? ' open' : ''}`} aria-hidden="true">
        {folder && <Icon name="chevron" size={12} />}
      </span>
      {folder ? <Icon name="folder" size={14} /> : <FileTypeIcon name={node.label} />}
      <span className="archive-name">{node.label}</span>
      {tag && <small className="archive-blocked">{tr(tag)}</small>}
      <span className="archive-size">{node.kind === 'file' ? formatBytes(node.size) : ''}</span>
      <span className="archive-time">{formatModified(node.modified, localTimes)}</span>
    </div>
  );
}

/** The list of what the archive holds, and the one entry opened from it. */
function Contents({
  id,
  source,
  path,
  actions,
  format,
  listing,
}: Shared & { format: string; listing: ArchiveListing }) {
  const tree = useMemo(() => buildTree(listing.entries), [listing]);
  const [open, setOpen] = useState(() => openAtFirst(tree));
  const [shown, setShown] = useState(ROW_STEP);
  const [selected, setSelected] = useState<string | null>(null);
  const [entry, setEntry] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const rows = useMemo(() => visibleRows(tree, open), [tree, open]);
  const drawn = rows.slice(0, shown);
  const current = selected ?? drawn[0]?.node.key ?? null;

  const toggle = (node: ArchiveNode) =>
    setOpen((old) => {
      const next = new Set(old);
      if (!next.delete(node.key)) next.add(node.key);
      return next;
    });
  const exportEntry = (name: string) => {
    setMessage({ text: tr('editor.archiveView.exportingEntry'), failed: false });
    call<string | null>('archive_entry_export', { source, path, entry: name }).then(
      // Null is a closed save dialog: nothing happened, so nothing is said.
      (saved) =>
        setMessage(
          saved
            ? { text: tr('editor.archiveView.exported', { path: saved }), failed: false }
            : null,
        ),
      (e: unknown) => setMessage({ text: errorText(e), failed: true }),
    );
  };
  const copyPath = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage({ text: tr('editor.archiveView.copiedPathInsideArchive'), failed: false });
    } catch {
      // The web view refused the clipboard, as it does without a user gesture.
      setMessage({ text: tr('editor.archiveView.couldNotCopyPath'), failed: true });
    }
  };
  const activate = (node: ArchiveNode) => {
    setSelected(node.key);
    setMessage(null);
    if (node.kind === 'directory') return toggle(node);
    const reason = blockedReason(node.kind);
    if (reason) return setMessage({ text: reason, failed: false });
    if (node.path) setEntry(node.path);
  };
  const itemsOf = (node: ArchiveNode): MenuItem[] => [
    {
      label: tr('editor.archiveEntry.export'),
      disabled: node.kind !== 'file' || !node.path,
      hint: node.kind === 'file' ? undefined : tr('editor.archiveView.onlyFileEntriesCanBe'),
      run: () => node.path && exportEntry(node.path),
    },
    {
      label: tr('editor.archiveView.copyPath'),
      run: () => void copyPath(node.path ?? node.label),
    },
  ];
  const focusRow = (key: string) => {
    setSelected(key);
    document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(key)}"]`)?.focus();
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    const { node, expanded } = drawn[index];
    if (isMenuKey(event)) {
      event.preventDefault();
      setSelected(node.key);
      return setMenu({ at: anchorBelow(event.currentTarget), items: itemsOf(node) });
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const next = drawn[index + step];
      if (next) focusRow(next.node.key);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate(node);
    } else if (node.kind === 'directory' && event.key === (expanded ? 'ArrowLeft' : 'ArrowRight')) {
      event.preventDefault();
      toggle(node);
    }
  };
  return (
    <>
      {/* Kept while an entry is open, so going back finds the same folders open at the same place. */}
      <div className="archive-list" hidden={entry !== null}>
        <FileTabBar path={path}>
          <span className="preview-count">
            {containerLabel(format)} · {countLabel(listing)}
          </span>
          {actions}
        </FileTabBar>
        {listing.truncated && (
          <p className="file-tab-banner" role="status">
            {tr('editor.archiveView.tooManyEntries', {
              count: listing.entries.length.toLocaleString('en-US'),
            })}
          </p>
        )}
        {message && (
          <p className="file-tab-banner" role={message.failed ? 'alert' : 'status'}>
            {message.text}
          </p>
        )}
        {rows.length === 0 ? (
          <Notice title={tr('editor.archiveView.emptyArchive')}>
            <p>{tr('editor.archiveView.noEntriesToShow')}</p>
          </Notice>
        ) : (
          <div
            className="archive-tree"
            role="tree"
            aria-label={tr('editor.archiveView.archiveEntries')}
          >
            {drawn.map((row, index) => (
              <Row
                key={row.node.key}
                row={row}
                selected={row.node.key === current}
                localTimes={listing.localTimes}
                activate={() => activate(row.node)}
                menu={(event) => {
                  event.preventDefault();
                  setSelected(row.node.key);
                  setMenu({ at: { x: event.clientX, y: event.clientY }, items: itemsOf(row.node) });
                }}
                onKey={(event) => onKey(event, index)}
              />
            ))}
            {rows.length > shown && (
              <button className="archive-more" onClick={() => setShown(shown + ROW_STEP)}>
                {tr('editor.archiveView.showMore', {
                  count: (rows.length - shown).toLocaleString('en-US'),
                })}
              </button>
            )}
          </div>
        )}
      </div>
      {entry !== null && (
        <ArchiveEntryView
          key={entry}
          id={id}
          source={source}
          path={path}
          entry={entry}
          message={message}
          back={() => {
            setEntry(null);
            setMessage(null);
          }}
          exportEntry={() => exportEntry(entry)}
        />
      )}
      {menu && (
        <ContextMenu
          label={tr('editor.archiveView.archiveEntryMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </>
  );
}

/**
 * An archive shown as the list of what it holds, read-only. Nothing is unpacked: the list comes
 * from the archive's own directory, and an entry is read only when it is opened.
 */
export function ArchiveView({
  id,
  source,
  path,
  actions,
  format,
  size,
  modified,
}: Shared & { format: string; size: number | null; modified: number | null }) {
  const { state, stop, retry } = useArchiveListing(id, source, path, { size, modified });
  if (state.status === 'done')
    return (
      <Contents
        id={id}
        source={source}
        path={path}
        actions={actions}
        format={format}
        listing={state.listing}
      />
    );
  return (
    <>
      <FileTabBar path={path}>
        <span className="preview-count">{containerLabel(format)}</span>
        {actions}
      </FileTabBar>
      {state.status === 'loading' && (
        <div className="archive-wait" role="status">
          <p>
            {tr('editor.archiveView.readingArchiveList')}
            {state.count > 0 &&
              ` ${tr('editor.archiveModel.entryCount', { count: state.count.toLocaleString('en-US') })}`}
          </p>
          {/* A gzipped tar has no index, so listing it reads the whole file. */}
          <button onClick={stop}>{tr('common.stop')}</button>
        </div>
      )}
      {state.status === 'stopped' && (
        <Notice title={tr('editor.archiveView.stoppedReadingList')}>
          <p>{tr('editor.archiveView.readTheListAgain')}</p>
          <button onClick={retry}>{tr('editor.archiveView.readAgain')}</button>
        </Notice>
      )}
      {state.status === 'failed' && (
        <Notice title={tr('editor.archiveView.cannotViewArchive')}>
          <p role="alert">{state.message}</p>
          <button onClick={retry}>{tr('editor.filePane.retry')}</button>
        </Notice>
      )}
    </>
  );
}
