import { useEffect, useMemo, useRef, useState } from 'react';
import { applyDrop, type DropTarget } from './workspaceDrop';
import { adjacentGroup, equalize, resize, type Divider } from './workspaceGeometry';
import {
  openDocument,
  pinDocument,
  type DocumentPlacement,
  type DocumentRef,
} from './workspaceTabs';
import {
  applyPreset,
  closeEmptyGroup,
  closeTab,
  findGroup,
  focusGroup,
  groupOfTab,
  groups,
  leaveTab,
  openBeside,
  openTab,
  parseSaved,
  selectTab,
  serialize,
  type Layout,
  type LayoutNode,
  type Preset,
  type Side,
  type Size,
  type TabRef,
} from './workspaceLayout';
import { openIn, restoreShape, seat, type Slot } from './workspaceRestore';

const STORAGE_KEY = 'dachsterm.layout';
/** Beside a group in a new one, or with no `side` into that group (a restored workspace). */
export type Beside = { groupId: string; side?: Side };

function readSaved() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // Blocked storage only costs the saved arrangement; the app starts with one group.
    return null;
  }
}

/** Workspace state. Actions are stable, so effects and listeners can hold them. */
export function useWorkspaceLayout() {
  const [layout, setLayout] = useState<Layout>(() => parseSaved(readSaved()));
  const [zoomRequested, setZoomRequested] = useState(false);
  const saved = useRef<string | null>(null);
  useEffect(() => {
    const value = serialize(layout.root);
    if (saved.current === value) return;
    saved.current = value;
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // The layout still works for this run; only the restart restore is lost.
    }
  }, [layout.root]);
  const actions = useMemo(
    () => ({
      /** Opens a tab, or with `beside` puts it in a new group next to that one. */
      open: (tab: TabRef, beside?: Beside) => {
        if (!beside) return setLayout((l) => openTab(l, tab));
        const { groupId, side } = beside;
        if (!side) return setLayout((l) => openIn(l, tab, groupId));
        setZoomRequested(false);
        setLayout((l) => openBeside(l, tab, groupId, side));
      },
      /** A saved workspace's shape; the tabs already open move to its first group. */
      restore: (root: LayoutNode, focused: string) => {
        setZoomRequested(false);
        setLayout((l) => restoreShape(l, root, focused));
      },
      /** A restored tab that has just opened goes to its saved place. */
      seat: (key: string, slot: Slot, orders: ReadonlyMap<string, number>) =>
        setLayout((l) => seat(l, key, slot, orders)),
      /** A file opened by a click: a preview unless pinned, in the group `placement` allows. */
      openDocument: (tab: DocumentRef, placement?: DocumentPlacement) => {
        if (placement?.keepVisible) setZoomRequested(false);
        setLayout((l) => openDocument(l, tab, placement));
      },
      pinDocument: (key: string) => setLayout((l) => pinDocument(l, key)),
      close: (key: string) => setLayout((l) => closeTab(l, key)),
      select: (groupId: string, key: string) => setLayout((l) => selectTab(l, groupId, key)),
      focus: (groupId: string) => setLayout((l) => focusGroup(l, groupId)),
      focusTab: (key: string) =>
        setLayout((l) => {
          const group = groupOfTab(l.root, key);
          return group ? focusGroup(l, group.id) : l;
        }),
      leave: (groupId: string) => setLayout((l) => leaveTab(l, groupId)),
      leaveTab: (key: string) =>
        setLayout((l) => {
          const group = groupOfTab(l.root, key);
          return group ? leaveTab(l, group.id) : l;
        }),
      closeEmpty: (groupId: string) => setLayout((l) => closeEmptyGroup(l, groupId)),
      drop: (key: string, target: DropTarget) => {
        // A new group is out of sight while zoomed, so show the arrangement it just changed.
        if (target.zone !== 'tabbar' && target.zone !== 'center') setZoomRequested(false);
        setLayout((l) => applyDrop(l, key, target));
      },
      preset: (preset: Preset) => {
        setZoomRequested(false);
        setLayout((l) => applyPreset(l, preset));
      },
      resizeDivider: (divider: Pick<Divider, 'path' | 'index'>, px: number, canvas: Size) =>
        setLayout((l) => {
          const root = resize(l.root, divider, px, canvas);
          return root === l.root ? l : { ...l, root };
        }),
      equalizeSplit: (path: number[]) => setLayout((l) => ({ ...l, root: equalize(l.root, path) })),
      moveFocus: (direction: Side) =>
        setLayout((l) => {
          const next = adjacentGroup(l.root, l.focused, direction);
          return next ? focusGroup(l, next) : l;
        }),
      toggleZoom: () => setZoomRequested((v) => !v),
    }),
    [],
  );
  const groupCount = groups(layout.root).length;
  return {
    ...actions,
    layout,
    groupCount,
    /** Zoom only means something while another group exists to return to. */
    zoomed: zoomRequested && groupCount > 1,
    focusedGroup: findGroup(layout.root, layout.focused)!,
  };
}
export type Workspace = ReturnType<typeof useWorkspaceLayout>;
