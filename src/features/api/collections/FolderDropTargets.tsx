import { useEffect, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { rowKey, type OpenCollection } from './model';
import { foldersOf } from './requestFolder';
import { folderDragEvent } from './requestFolderDrag';

export function FolderDropTargets({ collections }: { collections: OpenCollection[] }) {
  const t = useTranslation();
  const [visible, show] = useState(false);
  useEffect(() => {
    const change = (e: Event) => show((e as CustomEvent<boolean>).detail);
    window.addEventListener(folderDragEvent, change);
    return () => window.removeEventListener(folderDragEvent, change);
  }, []);
  if (!visible) return null;
  return (
    <div className="api-drop-folders" role="region" aria-label={t('api.destinationFolder')}>
      <strong>{t('api.dropIntoFolder')}</strong>
      <div className="api-folder-targets">
        {collections.map(
          ({ root, tree, error }) =>
            tree &&
            !error && (
              <div key={root}>
                <div
                  className="api-drop-folder"
                  data-request-folder
                  data-api-row={rowKey(root, '')}
                >
                  <Icon name="folder" size={14} />
                  <strong>{tree.name}</strong>
                </div>
                {foldersOf(tree.items).map((folder) => (
                  <div
                    key={folder.path}
                    className="api-drop-folder"
                    data-request-folder
                    data-api-row={rowKey(root, folder.path)}
                    title={tree.name + ' / ' + folder.path}
                  >
                    <Icon name="folder" size={14} />
                    {folder.path.includes('/') ? folder.path : folder.name}
                  </div>
                ))}
              </div>
            ),
        )}
        {!collections.some((c) => c.tree && !c.error) && (
          <p className="api-empty">{t('api.noDropCollection')}</p>
        )}
      </div>
    </div>
  );
}
