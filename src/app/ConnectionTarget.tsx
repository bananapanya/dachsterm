import type { KeyboardEventHandler, MouseEventHandler } from 'react';
import { Icon } from '../components/Icon';
import { useTranslation } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { destinationParts } from '../features/sessions/model';

/** Keep the name and destination readable even when open-tab actions share the row. */
export function ConnectionTarget({
  profile,
  shortcut,
  open,
  onContextMenu,
  onMenuKey,
}: {
  profile: Profile;
  shortcut: boolean;
  open: () => void;
  onContextMenu: MouseEventHandler<HTMLButtonElement>;
  onMenuKey: KeyboardEventHandler<HTMLButtonElement>;
}) {
  const t = useTranslation();
  const protocol = profile.protocol ?? 'ssh';
  const { address: endpoint, port } = destinationParts(profile);
  return (
    <button
      className={shortcut ? 'profile-shortcut-target' : 'profile-target'}
      onDoubleClick={open}
      onClick={(e) => {
        // Space and assistive technology dispatch a click without a pointer.
        if (e.detail === 0) open();
      }}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        onMenuKey(e);
        if (e.defaultPrevented || e.key !== 'Enter') return;
        // A newly focused authentication dialog must not also receive this Enter.
        e.preventDefault();
        open();
      }}
      title={`${profile.name}\n${t('tree.rowHint', { address: endpoint + port })}`}
    >
      <Icon name={profile.workspace === 'kubernetes' ? 'kube' : 'server'} size={14} />
      <span className="profile-info">
        <span className="profile-name">
          <strong>{profile.name}</strong>
          {protocol !== 'ssh' && (
            <span className={`protocol-badge ${protocol}`}>{protocol.toUpperCase()}</span>
          )}
        </span>
        <span className="row-detail">
          {endpoint}
          {port && (
            <>
              <wbr />
              <span className="profile-port">{port}</span>
            </>
          )}
        </span>
      </span>
    </button>
  );
}
