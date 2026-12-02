import { tr } from '../../lib/i18n';

/** Whether the OS lets the app notify, as `notification_permission` reads it (macOS only). */
export type OsPermission = 'allowed' | 'denied' | 'notAsked' | 'unknown';

export type PermissionNotice = {
  text: string;
  /** Asking again works only before an answer; after one, only the OS page can change it. */
  action: { kind: 'request' | 'settings'; label: string } | null;
};

/**
 * What the notification settings say about the OS permission, or null when there is nothing to
 * do. macOS asks once, on a banner that hides itself after a few seconds, and drops every
 * notification after a refusal without telling the app.
 */
export function permissionNotice(
  permission: OsPermission,
  asking: boolean,
): PermissionNotice | null {
  if (permission === 'denied')
    return {
      text: tr('terminal.osPermission.denied'),
      action: { kind: 'settings', label: tr('terminal.osPermission.openSettings') },
    };
  if (permission !== 'notAsked') return null;
  if (asking)
    return {
      text: tr('terminal.osPermission.asking'),
      action: null,
    };
  return {
    text: tr('terminal.osPermission.notAsked'),
    action: { kind: 'request', label: tr('terminal.osPermission.request') },
  };
}
