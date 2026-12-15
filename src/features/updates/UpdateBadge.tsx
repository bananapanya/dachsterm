import { tr } from '../../lib/i18n';
import { useEffect } from 'react';
import { Icon } from '../../components/Icon';
import { requestSettings } from '../../lib/settingsRequest';
import { badgeText, pendingVersion, startAutomaticChecks, useUpdateStatus } from './updateState';
import './updates.css';

/**
 * The title bar's update notice, there only while a new version waits or installs. It also runs
 * the automatic check, so the main window mounts it once.
 */
export function UpdateBadge() {
  const status = useUpdateStatus();
  useEffect(() => startAutomaticChecks(), []);
  const version = status && pendingVersion(status.phase);
  if (!status || !version) return null;
  const text = badgeText(status.phase, version);
  return (
    <button
      className="update-badge"
      aria-label={text}
      title={tr('updates.updateBadge.tooltip', { version })}
      onClick={() => requestSettings({ section: 'update' })}
    >
      <Icon name="download" size={14} />
      <span>{text}</span>
    </button>
  );
}
