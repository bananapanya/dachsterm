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
      title: '지금 배치를 작업 공간으로 저장…',
      group: '작업 공간',
      blocked: links.saveBlocked(),
      run: links.save,
    },
    { id: 'workspace.list', title: '작업 공간 열기…', group: '작업 공간', run: links.list },
    ...links.entries.map((entry): PaletteItem => ({
      id: `workspace:${entry.id}`,
      title: entry.name,
      group: '작업 공간',
      detail: '작업 공간 열기',
      run: () => links.open(entry),
    })),
  ];
}
