import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { TerminalSession } from '../features/terminal/session';
import { tr } from '../lib/i18n';
import { call, desktop, errorText, type Profile } from '../lib/ipc';
import { workspaceFolders } from '../lib/workspaceFolders';
import { LOCAL_CLUSTER } from './connectionSections';
import { sessionKey, type Opening, type TabPlace } from './tabOpening';
import type { Workspace } from './useWorkspaceLayout';
import { allTabs } from './workspaceLayout';
import { WorkspaceListDialog } from './WorkspaceListDialog';
import { WorkspaceOpenDialog, type OpenChoice } from './WorkspaceOpenDialog';
import { restorePlan, type PlannedTab, type RestorePlan } from './workspaceRestore';
import { WorkspaceSaveDialog } from './WorkspaceSaveDialog';
import {
  captureWorkspace,
  type Capture,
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
};

/** One restore in progress: where its tabs go as they open. A newer restore replaces it. */
type Restore = { orders: Map<string, number> };

const get = (id: string) => call<NamedWorkspace>('named_workspace_get', { id });
const save = (id: string | null, name: string, data: SavedWorkspace) =>
  call<NamedWorkspaceEntry>('named_workspace_save', { id, name, data });

/**
 * Named workspaces (IX.9): saving the window's terminal tabs and their layout under a name, and
 * opening them again on request. Nothing opens at start. Opening adds tabs and closes none.
 */
export function useNamedWorkspaces(sources: NamedWorkspaceSources) {
  const { workspace, sessions, profiles, locals, openTab } = sources;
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
  const capture = () => captureWorkspace(workspace.layout, { sessions });

  const openSaved = async (id: string, name = '') => {
    try {
      const saved = await get(id);
      const plan = restorePlan(saved.data, {
        profiles,
        locals,
        open: new Set(sessions.map((s) => s.profile.id)),
        configs: [],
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

  /** Lays the shape out first, then opens every tab into its group in saved order. */
  const restore = (saved: NamedWorkspace, plan: RestorePlan, choice: OpenChoice) => {
    void choice;
    workspaceFolders.set({ id: saved.id, name: saved.name, folders: saved.data.folders });
    workspace.restore(plan.root, plan.focused);
    const run: Restore = { orders: new Map() };
    running.current = run;
    for (const tab of plan.tabs) {
      if (tab.kind === 'chat') continue;
      const opened = (session: TerminalSession) => {
        if (running.current !== run) return;
        const key = sessionKey(session);
        run.orders.set(key, tab.slot.order);
        workspace.seat(key, tab.slot, new Map(run.orders));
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
  const dialogs = shown && (
    <>
      {shown.kind === 'save' && (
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
      {shown.kind === 'list' && (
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
          close={close}
        />
      )}
      {shown.kind === 'open' && (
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
      setShown({ kind: 'save', capture: capture() });
    },
    list: () => void refresh().then(() => setShown({ kind: 'list' })),
    open: (entry: NamedWorkspaceEntry) => void openSaved(entry.id, entry.name),
    dialogs,
  };
}
