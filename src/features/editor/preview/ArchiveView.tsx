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

const blockedTag: Partial<Record<ArchiveNode['kind'], string>> = {
  unsafe: '열 수 없음',
  link: '링크',
  special: '특수 항목',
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
      {tag && <small className="archive-blocked">{tag}</small>}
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
    setMessage({ text: '항목을 내보내는 중…', failed: false });
    call<string | null>('archive_entry_export', { source, path, entry: name }).then(
      // Null is a closed save dialog: nothing happened, so nothing is said.
      (saved) => setMessage(saved ? { text: `내보냈습니다: ${saved}`, failed: false } : null),
      (e: unknown) => setMessage({ text: errorText(e), failed: true }),
    );
  };
  const copyPath = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage({ text: '압축 파일 안의 경로를 복사했습니다.', failed: false });
    } catch {
      // The web view refused the clipboard, as it does without a user gesture.
      setMessage({ text: '경로를 복사하지 못했습니다.', failed: true });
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
      label: '내보내기…',
      disabled: node.kind !== 'file' || !node.path,
      hint: node.kind === 'file' ? undefined : '파일 항목만 이 PC로 저장할 수 있습니다.',
      run: () => node.path && exportEntry(node.path),
    },
    { label: '경로 복사', run: () => void copyPath(node.path ?? node.label) },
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
            항목이 너무 많아 앞의 {listing.entries.length.toLocaleString('en-US')}개만 표시합니다.
            나머지는 압축을 풀어서 확인하세요.
          </p>
        )}
        {message && (
          <p className="file-tab-banner" role={message.failed ? 'alert' : 'status'}>
            {message.text}
          </p>
        )}
        {rows.length === 0 ? (
          <Notice title="빈 압축 파일입니다">
            <p>표시할 항목이 없습니다.</p>
          </Notice>
        ) : (
          <div className="archive-tree" role="tree" aria-label="압축 파일 항목">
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
                나머지 {(rows.length - shown).toLocaleString('en-US')}개 중 더 보기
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
          label="압축 항목 메뉴"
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
            압축 파일의 목록을 읽는 중…
            {state.count > 0 && ` 항목 ${state.count.toLocaleString('en-US')}개`}
          </p>
          {/* A gzipped tar has no index, so listing it reads the whole file. */}
          <button onClick={stop}>중지</button>
        </div>
      )}
      {state.status === 'stopped' && (
        <Notice title="목록 읽기를 중지했습니다">
          <p>압축 파일 안을 보려면 목록을 다시 읽으세요.</p>
          <button onClick={retry}>다시 읽기</button>
        </Notice>
      )}
      {state.status === 'failed' && (
        <Notice title="압축 파일 안을 볼 수 없습니다">
          <p role="alert">{state.message}</p>
          <button onClick={retry}>다시 시도</button>
        </Notice>
      )}
    </>
  );
}
