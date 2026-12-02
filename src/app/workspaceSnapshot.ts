import type { ChatWorkspace } from '../features/chat/chatPlaces';
import type { TerminalSession } from '../features/terminal/session';
import type { TunnelStatus } from '../features/tunnels/serverPorts';
import { belongsTo, isActive, type TunnelConfig } from '../features/tunnels/tunnelConfig';
import { tr, type MessageKey } from '../lib/i18n';
import type { NamedFolder } from '../lib/workspaceFolders';
import { localClusterOf } from './connectionSections';
import { tabKey, type GroupNode, type Layout, type LayoutNode } from './workspaceLayout';

/**
 * A named workspace as `named_workspace_*` keeps it (IX.9). It holds identifiers, positions,
 * folders and names only: never a secret, a reference to one, a command or terminal output. The
 * backend refuses any other field.
 */
export type SavedChatPlace = { kind: 'ssh'; profileId: string } | { kind: 'local' };
export type SavedTab =
  | { kind: 'saved'; profileId: string; label: string; folder?: string }
  | { kind: 'local'; targetId: string; label: string; cluster?: true; folder?: string }
  | { kind: 'chat'; place: SavedChatPlace; label: string; folder: string; program: string };
export type SavedNode =
  | { type: 'group'; tabs: SavedTab[]; active: number }
  | { type: 'split'; dir: 'row' | 'column'; sizes: number[]; children: SavedNode[] };
export type SavedWorkspace = {
  v: 1;
  root: SavedNode;
  /** The focused group's number, counting groups depth first. */
  focused: number;
  /** Saved tunnel configurations started once their session's tab connects. */
  tunnels: string[];
  folders: NamedFolder[];
};
export type NamedWorkspaceEntry = { id: string; name: string; updated: number };
export type NamedWorkspace = NamedWorkspaceEntry & { data: SavedWorkspace };

/** Tabs a workspace does not keep, by what the save window calls them. */
export const unsavedNames = {
  pod: 'app.workspaceSnapshot.kindPod',
  file: 'app.workspaceSnapshot.kindFile',
  review: 'app.workspaceSnapshot.kindReview',
  tool: 'app.workspaceSnapshot.kindTool',
  server: 'app.workspaceSnapshot.kindServer',
  game: 'app.workspaceSnapshot.kindGame',
  preview: 'app.workspaceSnapshot.kindPreview',
  chat: 'app.workspaceSnapshot.kindChat',
} as const satisfies Record<string, MessageKey>;
export type UnsavedKind = keyof typeof unsavedNames;

export const MAX_LABEL = 100;
/** The longest a workspace or folder name may be, in characters. */
export const MAX_NAME = 60;
const MAX_TABS = 64;

type SessionLike = Pick<
  TerminalSession,
  'tabId' | 'kind' | 'profile' | 'localTarget' | 'fileLocation' | 'snapshot'
> & { connectionId: string };
/** A chat tab as it would open again: its place, folder and program, and its header. */
export type ChatOf = (id: string) => (ChatWorkspace & { label: string }) | undefined;

export type CaptureSources = {
  sessions: readonly SessionLike[];
  /** Chat tabs; absent where chats are not kept. */
  chat?: ChatOf;
};

/** A tunnel offered for saving: one of a saved configuration, running on a tab being saved. */
export type TunnelChoice = { config: TunnelConfig; label: string };

export type Capture = {
  /** Null when no tab can be kept. */
  data: SavedWorkspace | null;
  tabs: SavedTab[];
  unsaved: Partial<Record<UnsavedKind, number>>;
  /** Tabs past the 64 a workspace keeps. */
  overflow: number;
  /** Saved tunnels running on the kept tabs, and those that start with their tab anyway. */
  tunnels: TunnelChoice[];
  autoStart: TunnelChoice[];
};

// Mirrors the backend's check (Rust `char::is_control`): such a path never reaches a typed `cd`.
const hasControl = (text: string) => /\p{Cc}/u.test(text);
export const shortLabel = (text: string) =>
  [...text].slice(0, MAX_LABEL).join('') || tr('app.workspaceSnapshot.tab');

/** The folder a terminal tab should open in again, or none for its login or home folder. */
export function folderOf(session: SessionLike): string | undefined {
  const { kind, profile } = session;
  if (kind === 'ssh' && (profile.tmuxSession || profile.workspace === 'kubernetes')) return;
  if (kind !== 'ssh' && kind !== 'local') return;
  if (kind === 'local' && localClusterOf(profile)) return;
  const folder = session.fileLocation() ?? session.snapshot().directory ?? undefined;
  return folder && !hasControl(folder) && new TextEncoder().encode(folder).length <= 4096
    ? folder
    : undefined;
}

function savedSession(session: SessionLike): SavedTab | UnsavedKind {
  const folder = folderOf(session);
  const at = folder ? { folder } : {};
  if (session.kind === 'pod') return 'pod';
  if (session.kind === 'local' && session.localTarget) {
    const cluster = localClusterOf(session.profile) ? { cluster: true as const } : {};
    const label = shortLabel(session.localTarget.name);
    return { kind: 'local', targetId: session.localTarget.id, label, ...cluster, ...at };
  }
  if (session.kind === 'local') return 'pod';
  return {
    kind: 'saved',
    profileId: session.profile.id,
    label: shortLabel(session.profile.name),
    ...at,
  };
}

function savedGroup(group: GroupNode, sources: CaptureSources, capture: Capture) {
  const kept: { tab: SavedTab; key: string }[] = [];
  for (const ref of group.tabs) {
    let saved: SavedTab | UnsavedKind;
    if (ref.kind === 'session') {
      const session = sources.sessions.find((s) => s.tabId === ref.tabId);
      saved = session ? savedSession(session) : 'pod';
    } else if (ref.kind === 'chat') {
      const chat = sources.chat?.(ref.id);
      saved = chat
        ? {
            kind: 'chat',
            place:
              chat.kind === 'ssh' ? { kind: 'ssh', profileId: chat.profileId } : { kind: 'local' },
            label: shortLabel(chat.label),
            folder: chat.folder,
            program: chat.program,
          }
        : 'chat';
    } else saved = ref.kind === 'diff' ? 'file' : ref.kind;
    if (typeof saved === 'string') capture.unsaved[saved] = (capture.unsaved[saved] ?? 0) + 1;
    else if (capture.tabs.length + kept.length >= MAX_TABS) capture.overflow += 1;
    else kept.push({ tab: saved, key: tabKey(ref) });
  }
  return kept;
}

/**
 * What "save the layout as a workspace" keeps: terminal tabs on saved connections or this PC's
 * shells, and chat tabs when `chat` is given, in their groups. Groups left without a tab go, and a
 * split left with one child becomes that child.
 */
export function captureWorkspace(
  layout: Layout,
  sources: CaptureSources,
  running: { tunnels: readonly TunnelStatus[]; configs: readonly TunnelConfig[] } = {
    tunnels: [],
    configs: [],
  },
): Capture {
  const capture: Capture = {
    data: null,
    tabs: [],
    unsaved: {},
    overflow: 0,
    tunnels: [],
    autoStart: [],
  };
  let focused = 0;
  let savedGroups = 0;
  const walk = (node: LayoutNode): SavedNode | null => {
    if (node.type === 'group') {
      const kept = savedGroup(node, sources, capture);
      if (!kept.length) return null;
      if (node.id === layout.focused) focused = savedGroups;
      savedGroups += 1;
      capture.tabs.push(...kept.map((k) => k.tab));
      const active = Math.max(
        0,
        kept.findIndex((k) => k.key === node.active),
      );
      return { type: 'group', tabs: kept.map((k) => k.tab), active };
    }
    const children: { node: SavedNode; size: number }[] = [];
    node.children.forEach((child, i) => {
      const saved = walk(child);
      if (saved) children.push({ node: saved, size: node.sizes[i] });
    });
    if (!children.length) return null;
    if (children.length === 1) return children[0].node;
    const total = children.reduce((sum, c) => sum + c.size, 0);
    return {
      type: 'split',
      dir: node.dir,
      sizes: children.map((c) => Math.round((c.size / total) * 10000) / 10000 || 0.0001),
      children: children.map((c) => c.node),
    };
  };
  const root = walk(layout.root);
  if (!root) return capture;
  const profiles = new Set(capture.tabs.flatMap((t) => (t.kind === 'saved' ? [t.profileId] : [])));
  const connections = new Set(
    sources.sessions
      .filter((s) => s.kind === 'ssh' && profiles.has(s.profile.id))
      .map((s) => s.connectionId),
  );
  for (const config of running.configs) {
    if (!profiles.has(config.profileId)) continue;
    const live = running.tunnels.some(
      (t) => isActive(t) && connections.has(t.connectionId) && belongsTo(t, config),
    );
    if (!live) continue;
    const choice = { config, label: shortLabel(config.name) };
    (config.autoStart ? capture.autoStart : capture.tunnels).push(choice);
  }
  capture.data = { v: 1, root, focused, tunnels: [], folders: [] };
  return capture;
}

/** "Not saved: 2 files · 1 game", or empty when every tab is kept. */
export function unsavedText({ unsaved, overflow }: Pick<Capture, 'unsaved' | 'overflow'>) {
  const kinds = (Object.keys(unsavedNames) as UnsavedKind[])
    .filter((kind) => unsaved[kind])
    .map((kind) =>
      tr('app.workspaceSnapshot.kindCount', {
        kind: { key: unsavedNames[kind] },
        count: unsaved[kind]!,
      }),
    );
  if (overflow) kinds.push(tr('app.workspaceSnapshot.overflow', { count: overflow }));
  return kinds.length ? tr('app.workspaceSnapshot.notSaved', { list: kinds.join(' · ') }) : '';
}

/** A name as the backend keeps it, and as names are compared. */
export const cleanName = (name: string) => name.normalize('NFC').trim();

/** Where a tunnel goes, in the words the tunnel window uses. */
export const tunnelRoute = (c: Pick<TunnelConfig, 'kind' | 'port' | 'host' | 'targetPort'>) =>
  c.kind === 'dynamic'
    ? `SOCKS5 ${c.port}`
    : tr(
        c.kind === 'remote'
          ? 'app.workspaceSnapshot.routeRemote'
          : 'app.workspaceSnapshot.routeLocal',
        {
          port: c.port,
          host: c.host,
          target: c.targetPort,
        },
      );
