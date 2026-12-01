import { useEffect, useState } from 'react';
import { savedEditor, type InstalledEditor } from '../lib/externalEdit';
import { call } from '../lib/ipc';

/**
 * The editors installed here that open a folder as a project (`editor_list` marks them). Asked
 * for only while a tab can use them, and again for each such tab, since editors come and go.
 */
export function useFolderEditors(enabled: boolean) {
  const [editors, setEditors] = useState<InstalledEditor[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    call<InstalledEditor[]>('editor_list').then(
      (list) => {
        if (alive) setEditors(list.filter((editor) => editor.folders));
      },
      () => {
        // Without the list no editor is known to open folders, and the menu item stays away.
      },
    );
    return () => {
      alive = false;
    };
  }, [enabled]);
  return editors;
}

/**
 * Whether the external editor the user chose is one of them. Read when a menu opens, because the
 * choice may have changed since. An editor picked by its path counts when it is a known install.
 */
export function editorOpensFolders(editors: readonly InstalledEditor[]) {
  const saved = savedEditor();
  return editors.some((editor) => editor.id === saved || editor.path === saved);
}
