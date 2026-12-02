import { call } from '../lib/ipc';
import type { NamedWorkspace, NamedWorkspaceEntry, SavedWorkspace } from './workspaceSnapshot';

/** The backend's named workspaces (IX.9). Renaming and folder changes are a read, then a save. */
export const getWorkspace = (id: string) => call<NamedWorkspace>('named_workspace_get', { id });
export const saveWorkspace = (id: string | null, name: string, data: SavedWorkspace) =>
  call<NamedWorkspaceEntry>('named_workspace_save', { id, name, data });
