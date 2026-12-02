// Isolated UI fixture. This is not part of the production entry point.
import { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkspaceFolderDialog } from '../../../src/app/WorkspaceFolderDialog';
import { WorkspaceListDialog } from '../../../src/app/WorkspaceListDialog';
import { WorkspaceOpenDialog, type OpenChoice } from '../../../src/app/WorkspaceOpenDialog';
import { restorePlan } from '../../../src/app/workspaceRestore';
import { WorkspaceSaveDialog } from '../../../src/app/WorkspaceSaveDialog';
import type {
  Capture,
  NamedWorkspace,
  NamedWorkspaceEntry,
  SavedWorkspace,
} from '../../../src/app/workspaceSnapshot';
import type { LocalTarget } from '../../../src/features/terminal/sessionTypes';
import type { TunnelConfig } from '../../../src/features/tunnels/tunnelConfig';
import { blankProfile, UserError, type Profile } from '../../../src/lib/ipc';
import type { NamedFolder } from '../../../src/lib/workspaceFolders';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

export type NamedWorkspaceFixture =
  | { view: 'save'; capture: Capture; entries: NamedWorkspaceEntry[]; initialName?: string }
  | {
      view: 'open';
      name: string;
      saved: SavedWorkspace | null;
      problem?: string;
      profiles: Partial<Profile>[];
      locals: LocalTarget[];
      configs: TunnelConfig[];
      existing: number;
    }
  | {
      view: 'folder';
      workspace: string;
      place: string;
      path: string;
      /** The error adding gives, when it fails. */
      fail?: string;
    }
  | {
      view: 'list';
      entries: NamedWorkspaceEntry[];
      /** By ID: the workspace, or the error its read gives. */
      details: Record<string, NamedWorkspace | string>;
    };

declare global {
  interface Window {
    __namedWorkspace: NamedWorkspaceFixture;
    /** What the windows asked for, in order. */
    __namedWorkspaceCalls: unknown[][];
    __namedWorkspaceClosed: boolean;
  }
}

applyTheme(getCurrentTheme());
window.__namedWorkspaceCalls = [];
window.__namedWorkspaceClosed = false;
const record = (...call: unknown[]) => window.__namedWorkspaceCalls.push(call);
const close = () => {
  window.__namedWorkspaceClosed = true;
};

function List({ fixture }: { fixture: Extract<NamedWorkspaceFixture, { view: 'list' }> }) {
  const [entries, setEntries] = useState(fixture.entries);
  const [details, setDetails] = useState(fixture.details);
  // Stable like the app's, since the window reads again when it changes.
  const load = useCallback(
    (id: string) => {
      const detail = details[id];
      return typeof detail === 'string'
        ? Promise.reject(new UserError(detail))
        : Promise.resolve(detail);
    },
    [details],
  );
  return (
    <WorkspaceListDialog
      entries={entries}
      load={load}
      open={(id) => record('open', id)}
      rename={async (id, name) => {
        record('rename', id, name);
        if (entries.some((e) => e.name === name && e.id !== id))
          throw new UserError('같은 이름의 작업 공간이 있습니다.');
        setEntries((list) => list.map((e) => (e.id === id ? { ...e, name } : e)));
      }}
      remove={async (id) => {
        record('remove', id);
        setEntries((list) => list.filter((e) => e.id !== id));
      }}
      removeFolder={async (id, folder: NamedFolder) => {
        record('removeFolder', id, folder.path);
        const detail = details[id] as NamedWorkspace;
        const folders = detail.data.folders.filter((f) => f !== folder);
        setDetails({ ...details, [id]: { ...detail, data: { ...detail.data, folders } } });
      }}
      close={close}
    />
  );
}

function Fixture() {
  const fixture = window.__namedWorkspace;
  if (fixture.view === 'save')
    return (
      <WorkspaceSaveDialog
        capture={fixture.capture}
        entries={fixture.entries}
        initialName={fixture.initialName ?? ''}
        save={async (name, replace, tunnels) => {
          record('save', name, replace?.id ?? null, tunnels);
        }}
        close={close}
      />
    );
  if (fixture.view === 'open') {
    const profiles = fixture.profiles.map((p) => ({ ...blankProfile(), ...p }));
    const plan =
      fixture.saved &&
      restorePlan(fixture.saved, {
        profiles,
        locals: fixture.locals,
        open: new Set(),
        configs: fixture.configs,
      });
    return (
      <WorkspaceOpenDialog
        name={fixture.name}
        plan={plan}
        problem={fixture.problem}
        existing={fixture.existing}
        open={(choice: OpenChoice) => record('open', choice)}
        close={close}
      />
    );
  }
  if (fixture.view === 'folder')
    return (
      <WorkspaceFolderDialog
        workspace={fixture.workspace}
        place={fixture.place}
        path={fixture.path}
        add={async (name) => {
          record('addFolder', name);
          if (fixture.fail) throw new UserError(fixture.fail);
        }}
        close={close}
      />
    );
  return <List fixture={fixture} />;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
