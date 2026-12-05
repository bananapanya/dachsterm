import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { loadChatHistory, originOf, type ChatRecord } from '../features/chat/chatHistory';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { TerminalSession } from '../features/terminal/session';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import { recordActivity } from '../lib/activity';
import { runningAgentsNow } from '../lib/agentSessions';
import { sessionTab } from '../lib/handoff';
import { tr } from '../lib/i18n';
import { call, desktop, errorText, type Profile } from '../lib/ipc';
import { workspaceFolders } from '../lib/workspaceFolders';
import { viaOf, type ChatTarget } from './chatTarget';
import { LOCAL_CLUSTER } from './connectionSections';
import { getWorkspace as get, saveWorkspace as save } from './namedWorkspaceCalls';
import { runningTunnels } from './runningTunnels';
import type { LaunchResult } from '../features/terminal/launch';
import { sessionKey, type Opening, type TabPlace } from './tabOpening';
import type { Beside, Workspace } from './useWorkspaceLayout';
import { allTabs } from './workspaceLayout';
import { WorkspaceListDialog } from './WorkspaceListDialog';
import { WorkspaceOpenDialog, type OpenChoice } from './WorkspaceOpenDialog';
import { resumePlan } from './agentRestore';
import { tabAgent } from './lastWorkCapture';
import { rememberRestored, restoredTab, settleRestored } from './restoredTabs';
import { useLastWork } from './useLastWork';
import {
  restorePlan,
  type PlannedTab,
  type PlannedWindow,
  type RestorePlan,
  type Slot,
} from './workspaceRestore';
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
  type WindowBounds,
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
  chats: {
    savedOf: ChatOf;
    restore: (target: ChatTarget, beside: Beside, origin?: ReturnType<typeof originOf>) => string;
  };
  /** `App`'s move of a connected tab to a window of its own, for restored windows (AW.12). */
  detach?: (session: TerminalSession, bounds?: WindowBounds) => Promise<void>;
};

/** What opening saved work restores: under a workspace's name, or the unnamed last work. */
export type RestoreRequest = {
  named: { id: string; name: string } | null;
  data: SavedWorkspace;
  plan: RestorePlan;
  choice: OpenChoice;
};

/** Longest a restore waits for its tabs to open, as one asking for a password may never be. */
const settleMs = 60_000;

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
 * opening them again on request. Opening adds tabs and closes none. The unnamed last work, which
 * may open at start, shares the format and the restore (`useLastWork`, AW.12).
 */
export function useNamedWorkspaces(sources: NamedWorkspaceSources) {
  const { workspace, sessions, profiles, locals, openTab, chats, detach } = sources;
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
      { sessions, chat: chats.savedOf, agent: tabAgent, folder: (s) => restoredTab(s)?.folder },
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

  const placeOf = (tab: Exclude<PlannedTab, { kind: 'chat' }> | PlannedWindow['tab']): TabPlace =>
    tab.kind === 'local'
      ? { kind: 'local', target: tab.target, cluster: tab.cluster ? LOCAL_CLUSTER : undefined }
      : { kind: 'saved', profile: tab.profile };

  /**
   * Lays the shape out first, then opens every terminal tab into its group in saved order. Chosen
   * chats and tunnels of a session wait for its first restored tab to connect. A tab that ran an
   * agent types one line to continue it when chosen (AW.12), and a window's tab moves to its own
   * window once connected. Resolves once every terminal tab opened, or after a minute.
   */
  const restore = async ({ named, data, plan, choice }: RestoreRequest) => {
    const histories = plan.tabs.some((t) => t.kind === 'chat' && t.history) && choice.chats;
    const records: ChatRecord[] = histories ? await loadChatHistory().catch(() => []) : [];
    if (named) workspaceFolders.set({ ...named, folders: data.folders });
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
      const record = records.find((r) => r.id === chat.history);
      const beside = { groupId: chat.slot.groupId };
      return chats.restore({ place, folder, program }, beside, record && originOf(record));
    };
    for (const chat of now) seat(chat.slot, openChat(chat));
    const alive = new Set([
      ...(runningAgentsNow() ?? []).map((a) => a.sessionId),
      ...sessions.flatMap((s) => s.programStatus.agentSession()?.sessionId ?? []),
    ]);
    const terminals = plan.tabs.filter((t) => t.kind !== 'chat');
    let waiting = terminals.length + plan.windows.length;
    let settled = () => {};
    const done = new Promise<void>((resolve) => {
      settled = resolve;
      if (!waiting) resolve();
      setTimeout(resolve, settleMs);
    });
    const open = (
      tab: Exclude<PlannedTab, { kind: 'chat' }> | PlannedWindow['tab'],
      beside: Beside,
      placed: (session: TerminalSession) => void,
      window?: PlannedWindow,
    ) => {
      const { profile } = tab.kind === 'saved' ? tab : { profile: null };
      // Only a plain SSH shell or this PC's takes the line; a tmux tab's agent never stopped.
      const tmux = !!profile?.tmuxSession;
      const shell = !profile || (profile.protocol === 'ssh' && profile.workspace !== 'kubernetes');
      const enabled = choice.agents && shell;
      const line = resumePlan(tab.agent, { enabled, tmux, alive });
      const folder = (tab.kind === 'saved' && tab.folder) || '';
      let session: TerminalSession | undefined;
      openTab(placeOf(tab), {
        folder: tab.folder,
        beside,
        restored: true,
        ...(line ? { launch: { folder, command: line.command } } : {}),
        // An agent that was in the agent channel joins again, with a new token (AW.10).
        ...(line && tab.agent?.channel ? { channel: true as const } : {}),
        opened: (opened) => {
          session = opened;
          const bound = window ? { window: window.bounds ?? null } : {};
          rememberRestored(opened, {
            folder: tab.folder,
            agent: line ? tab.agent : undefined,
            ...bound,
          });
          if (--waiting === 0) settled();
          placed(opened);
        },
        launched: (result) => {
          if (!session) return;
          if (result === 'typed' || result === 'sent') {
            settleRestored(session, 'agent');
            if (line?.latest) session.notice(tr('app.lastWork.latest'));
          }
          if (window) void toWindow(session, window, result);
        },
      });
    };
    /** A window's tab goes to its own window once its line is in; a failed connection stays a tab. */
    const toWindow = async (
      session: TerminalSession,
      window: PlannedWindow,
      result: LaunchResult,
    ) => {
      if (result !== 'ended' && detach) await detach(session, window.bounds);
      if (session.disposed) return;
      settleRestored(session, 'window');
      if (result !== 'ended') session.notice(tr('app.lastWork.windowFailed'));
    };
    for (const tab of terminals)
      open(tab, { groupId: tab.slot.groupId }, (session) => {
        if (running.current !== run) return;
        seat(tab.slot, sessionKey(session));
        run.waits.watch(session);
      });
    for (const window of plan.windows)
      open(window.tab, { groupId: plan.focused }, () => {}, window);
    return done;
  };

  const store = async (name: string, replace: NamedWorkspaceEntry | null, data: SavedWorkspace) => {
    // Overwriting keeps the named folders of the workspace being replaced.
    const folders = replace ? (await get(replace.id)).data.folders : [];
    const kept = { ...data, folders };
    const entry = await save(replace?.id ?? null, name, kept);
    workspaceFolders.set({ id: entry.id, name: entry.name, folders: kept.folders });
    await refresh();
  };

  useLastWork({ workspace, sessions, chat: chats.savedOf, restore });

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
          open={(choice) => {
            const { workspace: saved, plan } = shown;
            const named = saved && { id: saved.id, name: saved.name };
            if (named && plan) void restore({ named, data: saved.data, plan, choice });
          }}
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
