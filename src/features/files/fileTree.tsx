import { tr } from '../../lib/i18n';
import { formatBytes } from '../../lib/formatBytes';
import {
  useEffect,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
} from 'react';
import { Icon, type IconName } from '../../components/Icon';
import { ContextMenu, type MenuItem, type MenuRequest } from '../../components/ContextMenu';
import { useFileDecorations } from '../../components/fileDecorations';
import { useFileOpener } from '../../components/fileOpen';
import {
  childPath,
  flattenTree,
  type ClickKeys,
  type FileEntry,
  type FileListView,
} from './fileList';
import { isWindowsPath } from './pathSegments';
import { TabStopContext, useTreeKeys, type TreeNav } from './useTreeKeys';
import './files.css';

type Tree<T> = {
  root: string;
  expanded: ReadonlySet<string>;
  children: ReadonlyMap<string, { entries: T[]; source: object }>;
};
type Listing<T> = { path: string; entries: T[] };

/**
 * Folders open in place. Each row's name is its path relative to the listed folder, so the panels'
 * existing "listed folder + name" paths reach nested files unchanged. Children remember which root
 * listing they belong to: refreshing the root also refreshes every open folder.
 */
export function useFileTree<T extends FileEntry>(
  listing: Listing<T>,
  view: FileListView,
  list: (path: string) => Promise<{ entries: T[] }>,
  /** What the keyboard needs from the panel: its selection and how it lists another folder. */
  panel: {
    selection: string[];
    choose(row: T, keys: ClickKeys): void;
    go(path: string, select?: string): unknown;
  },
) {
  const decorations = useFileDecorations();
  const open = useFileOpener();
  // Each listing, the first one and every refresh, may bring new marks.
  useEffect(() => {
    // Absolute folders only: POSIX, and a local Windows drive.
    if (/^(\/|[A-Za-z]:[\\/])/.test(listing.path)) decorations?.listed(listing.path);
  }, [decorations, listing]);
  const [state, setState] = useState<Tree<T>>({
    root: listing.path,
    expanded: new Set(),
    children: new Map(),
  });
  const tree = useMemo<Tree<T>>(
    () =>
      state.root === listing.path
        ? state
        : { root: listing.path, expanded: new Set(), children: new Map() },
    [listing.path, state],
  );
  useEffect(() => {
    let alive = true;
    for (const folder of tree.expanded) {
      if (tree.children.get(folder)?.source === listing) continue;
      void list(childPath(listing.path, folder)).then(
        ({ entries }) => {
          if (!alive) return;
          setState((current) => {
            if (current.root !== listing.path) return current;
            const children = new Map(current.children);
            children.set(folder, { entries, source: listing });
            return { ...current, children };
          });
        },
        () => {
          // The folder was removed or became unreadable, so it can no longer stay open.
          if (!alive) return;
          setState((current) => {
            const expanded = new Set(current.expanded);
            expanded.delete(folder);
            return { ...current, expanded };
          });
        },
      );
    }
    return () => {
      alive = false;
    };
  }, [list, listing, tree]);
  const rows = useMemo(() => {
    const entries = new Map([...tree.children].map(([k, v]) => [k, v.entries]));
    return flattenTree(listing.entries, entries, tree.expanded, view).map((row) => ({
      ...row,
      path: childPath(listing.path, row.name),
    }));
  }, [listing.entries, listing.path, tree, view]);
  return {
    ...panel,
    path: listing.path,
    rows,
    /** The app's own menu items for one selected folder; none for anything else. */
    folderMenu: (path?: string): MenuItem[] => (path && decorations?.folderActions?.(path)) || [],
    /**
     * Opening one selected file: in a tab where this window has them, in an external editor, and
     * in the program this computer has for its type.
     */
    fileMenu: (
      path: string | undefined,
      external?: () => void,
      byDefault?: () => void,
    ): MenuItem[] => {
      // A folder or several files have none of these, so the menu does not list them greyed out.
      if (!path) return [];
      return [
        ...(open ? [{ label: tr('common.open'), run: () => open(path, true) }] : []),
        ...(external ? [{ label: tr('sftp.fileTree.openInExternalEditor'), run: external }] : []),
        ...(byDefault ? [{ label: tr('sftp.fileTree.openWithDefault'), run: byDefault }] : []),
        ...(decorations?.fileActions?.(path) ?? []),
      ];
    },
    toggle(folder: string) {
      const expanded = new Set(tree.expanded);
      if (!expanded.delete(folder)) expanded.add(folder);
      setState({ ...tree, expanded });
    },
  };
}

/**
 * The rows of a file panel. A right click on its empty part opens what the app adds for the folder
 * on screen, the same items a folder row's menu gets.
 */
export function FileListArea({
  tree,
  sorting,
  children,
  ...list
}: {
  tree: TreeNav;
  sorting?: { value: string; change: (value: string) => void };
} & HTMLAttributes<HTMLDivElement>) {
  const decorations = useFileDecorations();
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const keys = useTreeKeys(tree);
  const path = tree.path;
  return (
    <div
      {...list}
      {...keys.list}
      className="file-list"
      onContextMenu={(event) => {
        // A row opens the panel's own menu for the selection.
        if ((event.target as HTMLElement).closest('.file-tree-row')) return;
        const absolute = path.startsWith('/') || isWindowsPath(path);
        const items = (absolute && decorations?.folderActions?.(path)) || [];
        if (!items.length) return;
        event.preventDefault();
        // The first item's line would have nothing above it here.
        const [first, ...rest] = items;
        setMenu({
          at: { x: event.clientX, y: event.clientY },
          items: [{ ...first, separated: false }, ...rest],
        });
      }}
    >
      <div className="file-columns" aria-hidden={!sorting || undefined}>
        {[
          ['name', tr('common.name')],
          ['size', tr('sftp.filePanel.sizeColumn')],
          ['date', tr('sftp.filePanel.modifiedColumn')],
        ].map(([column, label]) => {
          if (!sorting) return <span key={column}>{label}</span>;
          const reverse = sorting.value === column + '-reverse';
          const active = reverse || sorting.value === column;
          const ascending = column === 'name' ? !reverse : reverse;
          return (
            <button
              key={column}
              aria-pressed={active}
              aria-label={
                active
                  ? tr(
                      ascending
                        ? 'sftp.filePanel.ascendingColumn'
                        : 'sftp.filePanel.descendingColumn',
                      { column: label },
                    )
                  : label
              }
              onClick={() =>
                sorting.change(sorting.value === column ? column + '-reverse' : column)
              }
            >
              {label}
              {active && <span aria-hidden="true">{ascending ? '↑' : '↓'}</span>}
            </button>
          );
        })}
      </div>
      <TabStopContext.Provider value={keys.stop}>{children}</TabStopContext.Provider>
      {menu && (
        <ContextMenu
          label={tr('sftp.fileTree.currentFolder')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}

export function FileAction({
  label,
  icon,
  ...button
}: { label: string; icon: IconName } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} {...button}>
      <Icon name={icon} size={15} />
    </button>
  );
}

export { FileTreeRow } from './FileTreeRow';
export { useSelected } from './useSelected';
export { formatBytes };
