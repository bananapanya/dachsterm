import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { TerminalSession } from '../features/terminal/session';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import { recordActivity } from '../lib/activity';
import { sessionTab } from '../lib/handoff';
import { tr } from '../lib/i18n';
import { call, desktop, errorText, type Profile } from '../lib/ipc';
import { workspaceFolders } from '../lib/workspaceFolders';
import { viaOf, type ChatTarget } from './chatTarget';
import { LOCAL_CLUSTER } from './connectionSections';
import { getWorkspace as get, saveWorkspace as save } from './namedWorkspaceCalls';
import { runningTunnels } from './runningTunnels';
import { sessionKey, type Opening, type TabPlace } from './tabOpening';
import type { Beside, Workspace } from './useWorkspaceLayout';
import { allTabs } from './workspaceLayout';
import { WorkspaceListDialog } from './WorkspaceListDialog';
import { WorkspaceOpenDialog, type OpenChoice } from './WorkspaceOpenDialog';
import { restorePlan, type PlannedTab, type RestorePlan, type Slot } from './workspaceRestore';
import { WorkspaceSaveDialog } from './WorkspaceSaveDialog';
import { useWorkspaceFolders } from './useWorkspaceFolders';
import { afterConnect, RestoreWaits, type PlannedChat } from './workspaceWaits';
import {
  captureWorkspace,
  type Capture,
  type ChatOf,
  type NamedWorkspace,
  type NamedWorkspaceEntry,
  type SavedWorkspace,
} from './workspaceSnapshot';

type Shown =
  | { kind: 'save'; capture: Capture }
  | { kind: 'list' }
  | {
      kind: 'open';
      name: string;
      workspace: NamedWorkspace | null;
      plan: RestorePlan | null;
      problem?: string;
    };

export type NamedWorkspaceSources = {
  workspace: Workspace;
  sessions: readonly TerminalSession[];
  profiles: readonly Profile[];
  locals: readonly LocalTarget[];
  /** `App`'s opening of a saved connection or a shell of this PC, password prompt included. */
  openTab: (place: TabPlace, opening: Opening) => void;
  /** Chat tabs as a workspace keeps them, and opening one into a group (`useChatTabs`). */
  chats: { savedOf: ChatOf; restore: (target: ChatTarget, beside: Beside) => string };
};

/**
 * One restore in progress: where its tabs go as they open, and the chats and tunnels waiting for a
 * connection. A newer restore replaces it and drops what still waits (design §6.2, opening 10).
 */
type Restore = { orders: Map<string, number>; waits: RestoreWaits<TerminalSession> };

/** Saved tunnels, read when a window opens. Unreadable ones leave the tunnels out, not the rest. */
const tunnelConfigs = () =>
  desktop ? call<TunnelConfig[]>('tunnel_configs').catch(() => []) : Promise.resolve([]);

/** Starts a waiting tunnel; a failure goes to the activity list, pointing at the tab. */
async function startTunnel(config: TunnelConfig, session: TerminalSession) {
  try {
    await call('tunnel_start', { id: session.connectionId, config });
  } catch (e) {
    recordActivity(
      {
        source: 'tunnel',
        level: 'error',
        title: tr('app.useNamedWorkspaces.tunnelFailed', { name: config.name }),
        body: errorText(e),
        open: sessionTab(session.tabId, session.connectionId),
      },
      false,
    );
  }
}

/**
 * Named workspaces (IX.9): saving the window's terminal tabs and their layout under a name, and
 * opening them again on request. Nothing opens at start. Opening adds tabs and closes none.
 */
export function useNamedWorkspaces(sources: NamedWorkspaceSources) {
  const { workspace, sessions, profiles, locals, openTab, chats } = sources;
  const [entries, setEntries] = useState<NamedWorkspaceEntry[]>([]);
  const [shown, setShown] = useState<Shown | null>(null);
  const current = useSyncExternalStore(workspaceFolders.subscribe, workspaceFolders.snapshot);
  const running = useRef<Restore | null>(null);
  const refresh = useCallback(async () => {
    if (!desktop) return [];
    const list = await call<NamedWorkspaceEntry[]>('named_workspace_list').catch(() => null);
    // The list window says why it cannot read; the palette only misses the workspaces.
    if (list) setEntries(list);
    return list ?? [];
  }, []);
  const folders = useWorkspaceFolders({
    workspace,
    sessions,
    profiles,
    locals,
    changed: () => void refresh(),
  });
  const capture = (configs: readonly TunnelConfig[] = []) =>
    captureWorkspace(
      workspace.layout,
      { sessions, chat: chats.savedOf },
      { tunnels: runningTunnels.snapshot(), configs },
    );

  const openSaved = async (id: string, name = '') => {
    try {
      const [saved, configs] = await Promise.all([get(id), tunnelConfigs()]);
      const plan = restorePlan(saved.data, {
        profiles,
        locals,
        open: new Set(sessions.map((s) => s.profile.id)),
        configs,
      });
      setShown({ kind: 'open', name: saved.name, workspace: saved, plan });
    } catch (e) {
      setShown({ kind: 'open', name, workspace: null, plan: null, problem: errorText(e) });
    }
  };

  const placeOf = (tab: Exclude<PlannedTab, { kind: 'chat' }>): TabPlace =>
    tab.kind === 'local'
      ? { kind: 'local', target: tab.target, cluster: tab.cluster ? LOCAL_CLUSTER : undefined }
      : { kind: 'saved', profile: tab.profile };

  /**
   * Lays the shape out first, then opens every terminal tab into its group in saved order. Chosen
   * chats and tunnels of a session wait for its first restored tab to connect.
   */
  const restore = (saved: NamedWorkspace, plan: RestorePlan, choice: OpenChoice) => {
    workspaceFolders.set({ id: saved.id, name: saved.name, folders: saved.data.folders });
    workspace.restore(plan.root, plan.focused);
    running.current?.waits.stop();
    const { now, waits } = afterConnect(plan, choice);
    const run: Restore = {
      orders: new Map(),
      waits: new RestoreWaits(waits, {
        tunnel: (config, session) => void startTunnel(config, session),
        chat: (chat, session) => seat(chat.slot, openChat(chat, session)),
      }),
    };
    running.current = run;
    const seat = (slot: Slot, key: string) => {
      if (running.current !== run) return;
      run.orders.set(key, slot.order);
      workspace.seat(key, slot, new Map(run.orders));
    };
    const openChat = (chat: PlannedChat, session?: TerminalSession) => {
      const { profile, folder, program } = chat;
      const place: ChatTarget['place'] = profile
        ? { kind: 'ssh', profile, via: session && viaOf(session) }
        : { kind: 'local', name: '' };
      return chats.restore({ place, folder, program }, { groupId: chat.slot.groupId });
    };
    for (const chat of now) seat(chat.slot, openChat(chat));
    for (const tab of plan.tabs) {
      if (tab.kind === 'chat') continue;
      const opened = (session: TerminalSession) => {
        if (running.current !== run) return;
        seat(tab.slot, sessionKey(session));
        run.waits.watch(session);
      };
      openTab(placeOf(tab), {
        folder: tab.folder,
        beside: { groupId: tab.slot.groupId },
        opened,
        restored: true,
      });
    }
  };

  const store = async (name: string, replace: NamedWorkspaceEntry | null, data: SavedWorkspace) => {
    // Overwriting keeps the named folders of the workspace being replaced.
    const folders = replace ? (await get(replace.id)).data.folders : [];
    const kept = { ...data, folders };
    const entry = await save(replace?.id ?? null, name, kept);
    workspaceFolders.set({ id: entry.id, name: entry.name, folders: kept.folders });
    await refresh();
  };

  const close = () => setShown(null);
  const dialogs = (
    <>
      {folders.dialog}
      {shown?.kind === 'save' && (
        <WorkspaceSaveDialog
          capture={shown.capture}
          entries={entries}
          initialName={current?.name ?? ''}
          save={(name, replace, tunnels) =>
            store(name, replace, { ...shown.capture.data!, tunnels })
          }
          close={close}
        />
      )}
      {shown?.kind === 'list' && (
        <WorkspaceListDialog
          entries={entries}
          load={get}
          open={(id) => void openSaved(id)}
          rename={async (id, name) => {
            const saved = await get(id);
            const entry = await save(id, name, saved.data);
            if (current?.id === id) workspaceFolders.set({ ...current, name: entry.name });
            await refresh();
          }}
          remove={async (id) => {
            await call('named_workspace_delete', { id });
            if (workspaceFolders.snapshot()?.id === id) workspaceFolders.set(null);
            await refresh();
          }}
          removeFolder={folders.removeFolder}
          close={close}
        />
      )}
      {shown?.kind === 'open' && (
        <WorkspaceOpenDialog
          name={shown.name}
          plan={shown.plan}
          problem={shown.problem}
          existing={allTabs(workspace.layout.root).length}
          open={(choice) =>
            shown.workspace && shown.plan && restore(shown.workspace, shown.plan, choice)
          }
          close={close}
        />
      )}
    </>
  );

  return {
    entries,
    refresh,
    current,
    /** Why there is nothing to save, or null. */
    saveBlocked: () => (capture().data ? null : tr('app.workspaceSnapshot.nothingToSave')),
    save: () => {
      void refresh();
      void tunnelConfigs().then((configs) => setShown({ kind: 'save', capture: capture(configs) }));
    },
    list: () => void refresh().then(() => setShown({ kind: 'list' })),
    open: (entry: NamedWorkspaceEntry) => void openSaved(entry.id, entry.name),
    /** A tab's folder menu items for the open workspace's named folders. */
    folderMenu: folders.menuOf,
    /** The palette's named folder items, which `go` takes to a tab's file view. */
    folderItems: folders.items,
    dialogs,
  };
}
