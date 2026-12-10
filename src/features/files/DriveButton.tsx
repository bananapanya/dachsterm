import { useEffect, useState } from 'react';
import { anchorBelow, ContextMenu, type MenuPoint } from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { tr } from '../../lib/i18n';
import { call } from '../../lib/ipc';
import { driveLabel } from './pathSegments';

const ask = (targetId: string) => call<string[]>('local_files_roots', { targetId });

/**
 * The drives of this PC, or the volumes of a Mac, one click away instead of typing a new path.
 * Shown only where there is more than one; asked again on every open, for a drive just plugged in.
 */
export function DriveButton({
  targetId,
  go,
}: {
  targetId: string;
  go: (folder: string) => unknown;
}) {
  const [roots, setRoots] = useState<string[]>([]);
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  useEffect(() => {
    let alive = true;
    ask(targetId).then(
      (found) => alive && setRoots(found),
      // Without the list the bar simply has no drive button; typing a path still works.
      () => alive && setRoots([]),
    );
    return () => {
      alive = false;
    };
  }, [targetId]);
  if (roots.length < 2) return null;
  return (
    <>
      <button
        type="button"
        className="address-drive"
        aria-label={tr('sftp.addressBar.drives')}
        title={tr('sftp.addressBar.drives')}
        aria-haspopup="menu"
        onClick={(event) => {
          setMenu(anchorBelow(event.currentTarget));
          void ask(targetId).then(setRoots, () => {
            // The list already on screen stays usable.
          });
        }}
      >
        <Icon name="drive" size={15} />
      </button>
      {menu && (
        <ContextMenu
          label={tr('sftp.addressBar.drives')}
          at={menu}
          items={roots.map((root) => ({ label: driveLabel(root), run: () => void go(root) }))}
          close={() => setMenu(null)}
        />
      )}
    </>
  );
}
