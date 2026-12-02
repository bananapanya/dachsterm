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
      text: 'macOS에서 DachsTerm 알림이 꺼져 있어 OS 알림이 표시되지 않습니다.',
      action: { kind: 'settings', label: '시스템 설정 열기' },
    };
  if (permission !== 'notAsked') return null;
  if (asking)
    return {
      text: 'macOS 알림 배너의 옵션에서 허용을 고르세요. 배너가 사라졌으면 알림 센터에 있습니다.',
      action: null,
    };
  return {
    text: 'macOS가 아직 DachsTerm 알림 허용을 받지 못했습니다. 허용하기 전에는 알림이 보이지 않을 수 있습니다.',
    action: { kind: 'request', label: '알림 허용 요청' },
  };
}
