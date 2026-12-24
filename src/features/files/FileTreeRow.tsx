import {
  memo,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { Icon } from '../../components/Icon';
import {
  fileMarkLabels,
  useFileDecorations,
  type FileMark,
} from '../../components/fileDecorations';
import { useFileOpener } from '../../components/fileOpen';
import { formatBytes } from '../../lib/formatBytes';
import { useGitDisplay } from '../../lib/gitDisplay';
import { tr, useLocale } from '../../lib/i18n';
import type { FileEntry, TreeRow } from './fileList';
import { modifiedText, nameParts, rowTooltip } from './nameParts';
import { TabStopContext } from './useTreeKeys';
import './files.css';

type RowHandlers = {
  toggle: () => void;
  /** A double click or Enter on a row that is not a file this window opens in a tab. */
  enter?: () => void;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu?: (event: MouseEvent<HTMLButtonElement>) => void;
};

/**
 * One row, drawn again only when what it shows changes. The panel renders for every transfer
 * reading, connection event and key in a dialog, which with thousands of rows held up the window.
 */
export function FileTreeRow<T extends FileEntry>({
  row,
  selected,
  disabled,
  ...handlers
}: {
  row: TreeRow<T> & { path?: string };
  selected: boolean;
  disabled?: boolean;
} & RowHandlers) {
  const decorations = useFileDecorations();
  const open = useFileOpener();
  const { treeMarks } = useGitDisplay();
  const stop = useContext(TabStopContext);
  // A link may lead to a folder, so a click only previews a plain file.
  const file = open && row.path && !row.directory && !row.symlink ? row.path : null;
  const pin = () => (file ? open?.(file, true) : handlers.enter?.());
  const preview = () => {
    if (row.directory) handlers.toggle();
    else if (file) open?.(file, false);
  };
  // The drawn row calls the handlers of the latest render through one unchanging object.
  const current = { ...handlers, pin, preview };
  const latest = useRef(current);
  useLayoutEffect(() => {
    latest.current = current;
  });
  const [actions] = useState<RowActions>(() => ({
    toggle: () => latest.current.toggle(),
    pin: () => latest.current.pin(),
    preview: () => latest.current.preview(),
    click: (event) => latest.current.onClick?.(event),
    menu: (event) => latest.current.onContextMenu?.(event),
  }));
  return (
    <DrawnRow
      row={row}
      selected={selected}
      disabled={disabled}
      tabIndex={stop === undefined ? undefined : stop === row.name ? 0 : -1}
      mark={row.path ? decorations?.mark(row.path) : undefined}
      treeMarks={treeMarks}
      actions={actions}
    />
  );
}

type RowActions = {
  toggle: () => void;
  pin: () => void;
  /** What a plain click adds to selecting the row. */
  preview: () => void;
  click: (event: MouseEvent<HTMLButtonElement>) => void;
  menu: (event: MouseEvent<HTMLButtonElement>) => void;
};

const DrawnRow = memo(function DrawnRow({
  row,
  selected,
  disabled,
  tabIndex,
  mark,
  treeMarks,
  actions,
}: {
  row: TreeRow;
  selected: boolean;
  disabled?: boolean;
  tabIndex?: number;
  mark?: FileMark;
  treeMarks: ReturnType<typeof useGitDisplay>['treeMarks'];
  actions: RowActions;
}) {
  // Nothing passed in changes with the display language.
  useLocale();
  // A folder's dots are part of its name.
  const { stem, extension } = row.directory
    ? { stem: row.label, extension: '' }
    : nameParts(row.label);
  const end = `${extension}${row.symlink ? ' ↗' : ''}`;
  return (
    <div className="file-tree-row" style={{ '--file-depth': row.depth } as CSSProperties}>
      {row.directory ? (
        <button
          type="button"
          className={`file-tree-toggle ${row.expanded ? 'open' : ''}`}
          aria-label={`${row.expanded ? tr('sftp.fileTree.collapse') : tr('sftp.fileTree.expand')}: ${row.label}`}
          aria-expanded={row.expanded}
          // The arrow keys open and close folders from the row.
          tabIndex={-1}
          onClick={actions.toggle}
        >
          <Icon name="chevron" size={12} />
        </button>
      ) : (
        <span className="file-tree-toggle" />
      )}
      <button
        title={rowTooltip(row)}
        disabled={disabled}
        tabIndex={tabIndex}
        onContextMenu={actions.menu}
        onClick={(event) => {
          // WebKit leaves a clicked button unfocused, and the keys would then go nowhere.
          event.currentTarget.focus({ preventScroll: true });
          actions.click(event);
          // A modifier only changes the selection.
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          actions.preview();
        }}
        onDoubleClick={actions.pin}
        onKeyDown={(event) => {
          const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
          if (event.key !== 'Enter' || !bare || event.nativeEvent.isComposing) return;
          // Not the button's own click: Enter does what a double click does.
          event.preventDefault();
          actions.pin();
        }}
        data-file-name={row.name}
        className={`file-row ${selected ? 'selected' : ''}`}
        aria-pressed={selected}
      >
        {row.directory ? <Icon name="folder" size={16} /> : <FileTypeIcon name={row.name} />}
        {/* Laid out apart, the stem and the type would be read as two words. */}
        <span
          className="file-name"
          aria-hidden="true"
          data-git-name={mark && treeMarks !== 'letter' ? mark : undefined}
        >
          <span className="file-name-stem">{stem}</span>
          {end && <span className="file-name-end">{end}</span>}
        </span>
        <span className="sr-only">{stem + end}</span>
        {mark &&
          (treeMarks === 'color' ? (
            <span className="sr-only">, Git {fileMarkLabels[mark]}</span>
          ) : (
            <small className="file-git-mark" data-mark={mark} title={`Git ${fileMarkLabels[mark]}`}>
              <span aria-hidden="true">{mark === 'folder' ? '•' : mark}</span>
              <span className="sr-only">, Git {fileMarkLabels[mark]}</span>
            </small>
          ))}
        {!row.directory && <small className="file-row-size">{formatBytes(row.size)}</small>}
        <small className="file-row-modified">{modifiedText(row.modified)}</small>
      </button>
    </div>
  );
});
