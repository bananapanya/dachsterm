import { tr } from '../lib/i18n';
import type { PaletteItem } from './paletteSearch';
import type { NamedWorkspaceEntry } from './workspaceSnapshot';

export type WorkspaceLinks = {
  entries: readonly NamedWorkspaceEntry[];
  /** Why the layout cannot be saved now, or null. */
  saveBlocked: () => string | null;
  save: () => void;
  list: () => void;
  open: (entry: NamedWorkspaceEntry) => void;
};

/** The palette's named workspace items (IX.9): save, the list window, and each saved workspace. */
export function workspaceItems(links: WorkspaceLinks): PaletteItem[] {
  return [
    {
      id: 'workspace.save',
      title: tr('app.workspaceItems.save'),
      group: 'workspace',
      blocked: links.saveBlocked(),
      run: links.save,
    },
    {
      id: 'workspace.list',
      title: tr('app.workspaceItems.list'),
      group: 'workspace',
      run: links.list,
    },
    ...links.entries.map((entry): PaletteItem => ({
      id: `workspace:${entry.id}`,
      title: entry.name,
      group: 'workspace',
      detail: tr('app.workspaceItems.open'),
      run: () => links.open(entry),
    })),
  ];
}
