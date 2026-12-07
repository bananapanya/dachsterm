import { tr } from '../../lib/i18n';
import { useEffect } from 'react';
import { Icon } from '../../components/Icon';
import { requestSettings } from '../../lib/settingsRequest';
import {
  pendingVersion,
  progressPercent,
  startAutomaticChecks,
  useUpdateStatus,
} from './updateState';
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
  const { phase } = status;
  const percent = phase.state === 'downloading' ? progressPercent(phase) : null;
  const text =
    phase.state === 'installing'
      ? tr('updates.updateBadge.installing', { version })
      : phase.state === 'downloading'
        ? tr('updates.updateBadge.downloading', {
            version,
            value2: percent === null ? '' : ` ${percent}%`,
          })
        : tr('updates.updateBadge.newVersion', { version });
  return (
    <button
      className="update-badge"
      aria-label={text}
      title={`${text} · ${tr('updates.updateBadge.installFromSettingsUpdate')}`}
      onClick={() => requestSettings({ section: 'update' })}
    >
      <Icon name="download" size={14} />
      <span>{text}</span>
    </button>
  );
}
