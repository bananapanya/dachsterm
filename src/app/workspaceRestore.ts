import { chatPrograms, type ChatProgram } from '../features/chat/chatPlaces';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import { tr, type MessageKey } from '../lib/i18n';
import type { AgentRun } from '../lib/agentResume';
import type { Profile } from '../lib/ipc';
import {
  allTabs,
  findGroup,
  groupOfTab,
  groups,
  openTab,
  replaceGroup,
  tabKey,
  withActive,
  type GroupNode,
  type Layout,
  type LayoutNode,
  type MakeId,
  type TabRef,
} from './workspaceLayout';
import type { SavedNode, SavedTab, SavedWorkspace, WindowBounds } from './workspaceSnapshot';

/** Where a restored tab goes: its group, its place among the group's restored tabs, and whether it shows. */
export type Slot = { groupId: string; order: number; active: boolean };
/** A saved tab resolved against what exists now. */
export type ResolvedTab = { label: string } & (
  | { kind: 'saved'; profile: Profile; folder?: string; agent?: AgentRun }
  | { kind: 'local'; target: LocalTarget; cluster: boolean; folder?: string; agent?: AgentRun }
  | {
      kind: 'chat';
      profile: Profile | null;
      folder: string;
      program: ChatProgram;
      history?: string;
    }
);
export type PlannedTab = ResolvedTab & { slot: Slot };
/** An independent window to open again, with its tab on a saved connection (AW.12). */
export type PlannedWindow = {
  tab: Extract<ResolvedTab, { kind: 'saved' }>;
  bounds?: WindowBounds;
};
export type Skipped = {
  /** Saved sessions deleted since, by the name they had. */
  deleted: string[];
  /** Shells this PC does not have (an uninstalled shell or WSL distribution). */
  shells: string[];
  /** Serial sessions already open in a tab: a device opens in one tab only. */
  serial: string[];
  /** Chats whose agent program this app does not know. */
  programs: string[];
  /** Saved tunnels deleted since, or whose session's tab is not opened. */
  tunnels: number;
};
export type RestorePlan = {
  /** The saved shape with new, empty groups. */
  root: LayoutNode;
  focused: string;
  /** In saved order: groups depth first, then each group's order. */
  tabs: PlannedTab[];
  windows: PlannedWindow[];
  tunnels: TunnelConfig[];
  skipped: Skipped;
};
export type PlanSources = {
  profiles: readonly Profile[];
  locals: readonly LocalTarget[];
  /** Saved sessions with a tab open now, by ID. */
  open: ReadonlySet<string>;
  configs: readonly TunnelConfig[];
};

const defaultId: MakeId = () => crypto.randomUUID();
const isProgram = (value: string): value is ChatProgram =>
  (chatPrograms as readonly string[]).includes(value);

/** The tabs a plan continues an agent in: terminal tabs and windows that ran one. */
export const agentTabs = (plan: Pick<RestorePlan, 'tabs' | 'windows'>) =>
  [...plan.tabs, ...plan.windows.map((w) => w.tab)].filter((t) => t.kind !== 'chat' && t.agent)
    .length;

/** How many things a plan leaves out, for the confirmation window. */
export const skippedCount = (s: Skipped) =>
  s.deleted.length + s.shells.length + s.serial.length + s.programs.length + s.tunnels;

function resolve(tab: SavedTab, sources: PlanSources, skipped: Skipped): ResolvedTab | null {
  const agent = tab.kind !== 'chat' && tab.agent ? { agent: tab.agent } : {};
  if (tab.kind === 'local') {
    const target = sources.locals.find((t) => t.id === tab.targetId);
    if (!target) return (void skipped.shells.push(tab.label), null);
    const cluster = !!tab.cluster;
    return { kind: 'local', label: tab.label, target, cluster, folder: tab.folder, ...agent };
  }
  if (tab.kind === 'chat') {
    if (!isProgram(tab.program)) return (void skipped.programs.push(tab.label), null);
    const profile =
      tab.place.kind === 'ssh'
        ? sources.profiles.find((p) => p.id === (tab.place as { profileId: string }).profileId)
        : null;
    if (profile === undefined) return (void skipped.deleted.push(tab.label), null);
    const history = tab.history ? { history: tab.history } : {};
    const { label, folder, program } = tab;
    return { kind: 'chat', label, profile, folder, program, ...history };
  }
  const profile = sources.profiles.find((p) => p.id === tab.profileId);
  if (!profile) return (void skipped.deleted.push(tab.label), null);
  if (profile.protocol === 'serial' && sources.open.has(profile.id))
    return (void skipped.serial.push(profile.name), null);
  return { kind: 'saved', label: profile.name, profile, folder: tab.folder, ...agent };
}

/**
 * What opening a saved workspace does: the saved shape with new group IDs, the tabs that can open
 * in each group, and what is left out and why. A group whose tabs are all left out goes, and a
 * split left with one child becomes that child.
 */
export function restorePlan(
  saved: SavedWorkspace,
  sources: PlanSources,
  makeId: MakeId = defaultId,
): RestorePlan {
  const skipped: Skipped = { deleted: [], shells: [], serial: [], programs: [], tunnels: 0 };
  const tabs: PlannedTab[] = [];
  let index = 0;
  let focused: string | null = null;
  let first: string | null = null;
  const build = (node: SavedNode): LayoutNode | null => {
    if (node.type === 'group') {
      const number = index++;
      const id = makeId();
      const kept = node.tabs.flatMap((tab, i) => {
        const resolved = resolve(tab, sources, skipped);
        return resolved ? [{ resolved, shown: i === node.active }] : [];
      });
      if (!kept.length) return null;
      const anyShown = kept.some((k) => k.shown);
      kept.forEach(({ resolved, shown }, order) =>
        tabs.push({
          ...resolved,
          slot: { groupId: id, order, active: shown || (!anyShown && order === 0) },
        }),
      );
      first ??= id;
      if (number === saved.focused) focused = id;
      return { type: 'group', id, tabs: [], active: '' };
    }
    const children: { node: LayoutNode; size: number }[] = [];
    node.children.forEach((child, i) => {
      const built = build(child);
      if (built) children.push({ node: built, size: node.sizes[i] });
    });
    if (!children.length) return null;
    if (children.length === 1) return children[0].node;
    const total = children.reduce((sum, c) => sum + c.size, 0);
    return {
      type: 'split',
      dir: node.dir,
      sizes: children.map((c) => c.size / total),
      children: children.map((c) => c.node),
    };
  };
  const root = build(saved.root) ?? { type: 'group', id: makeId(), tabs: [], active: '' };
  const windows = (saved.windows ?? []).flatMap((w): PlannedWindow[] => {
    const tab = resolve(w.tab, sources, skipped);
    if (tab?.kind !== 'saved') return [];
    return [{ tab, ...(w.bounds ? { bounds: w.bounds } : {}) }];
  });
  const opened = new Set(
    [...tabs, ...windows.map((w) => w.tab)].flatMap((t) =>
      t.kind === 'saved' ? [t.profile.id] : [],
    ),
  );
  const tunnels = saved.tunnels.flatMap((id) => {
    const config = sources.configs.find((c) => c.id === id);
    if (config && opened.has(config.profileId)) return [config];
    skipped.tunnels += 1;
    return [];
  });
  return {
    root,
    focused: focused ?? first ?? groups(root)[0].id,
    tabs,
    windows,
    tunnels,
    skipped,
  };
}

/**
 * Puts a restored shape in place. Tabs already open are not closed: they go to the end of the first
 * group, keeping the one that showed in the focused group shown there.
 */
export function restoreShape(layout: Layout, root: LayoutNode, focused: string): Layout {
  const existing = allTabs(layout.root);
  if (!existing.length) return { root, focused };
  const first = groups(root)[0];
  const shown = findGroup(layout.root, layout.focused)?.active || tabKey(existing[0]);
  return {
    root: replaceGroup(root, first.id, (g) => ({ ...g, tabs: existing, active: shown })),
    focused,
  };
}

/**
 * Opens a tab at the end of one group without moving focus. It shows only when its group showed
 * nothing. A group that is gone meanwhile leaves the usual opening.
 */
export function openIn(layout: Layout, tab: TabRef, groupId: string): Layout {
  const key = tabKey(tab);
  if (groupOfTab(layout.root, key)) return layout;
  if (!findGroup(layout.root, groupId)) return openTab(layout, tab);
  return {
    ...layout,
    root: replaceGroup(layout.root, groupId, (g) => ({
      ...g,
      tabs: [...g.tabs, tab],
      active: g.active || key,
    })),
  };
}

/**
 * Puts a restored tab where it was saved once it exists: its group's restored tabs in saved order
 * ahead of the others, and shown when it was the one shown. `orders` holds every restored tab seen
 * so far. A tab the user moved to another group meanwhile stays where they put it.
 */
export function seat(
  layout: Layout,
  key: string,
  slot: Slot,
  orders: ReadonlyMap<string, number>,
): Layout {
  const group = findGroup(layout.root, slot.groupId);
  if (!group || !group.tabs.some((t) => tabKey(t) === key)) return layout;
  const restored = group.tabs
    .filter((t) => orders.has(tabKey(t)))
    .sort((a, b) => orders.get(tabKey(a))! - orders.get(tabKey(b))!);
  const others = group.tabs.filter((t) => !orders.has(tabKey(t)));
  const tabs = [...restored, ...others];
  const same = tabs.every((t, i) => t === group.tabs[i]);
  if (same && (!slot.active || group.active === key)) return layout;
  const next = (g: GroupNode): GroupNode => {
    const placed = { ...g, tabs };
    return slot.active ? withActive(placed, key) : placed;
  };
  return { ...layout, root: replaceGroup(layout.root, slot.groupId, next) };
}

const names = (list: string[]) =>
  list.length > 3
    ? tr('app.workspaceRestore.namesMore', {
        names: list.slice(0, 3).join(', '),
        count: list.length - 3,
      })
    : list.join(', ');

/** What the confirmation window says a plan leaves out, one sentence each. */
export function skippedLines(s: Skipped): string[] {
  const lines: string[] = [];
  const line = (list: string[], key: MessageKey) =>
    list.length && lines.push(tr(key, { count: list.length, names: names(list) }));
  line(s.deleted, 'app.workspaceRestore.skipDeleted');
  line(s.shells, 'app.workspaceRestore.skipShells');
  line(s.serial, 'app.workspaceRestore.skipSerial');
  line(s.programs, 'app.workspaceRestore.skipPrograms');
  if (s.tunnels) lines.push(tr('app.workspaceRestore.skipTunnels', { count: s.tunnels }));
  return lines;
}
