import { useEffect, useState } from 'react';
import { call, desktop, errorText } from '../../lib/ipc';
import { permissionNotice, type OsPermission } from './osPermission';

/**
 * The OS side of the notification settings: shown only when the OS keeps notifications from
 * showing. Read again when the window regains focus, since the answer changes in the OS settings.
 */
export function NotificationPermission() {
  const [permission, setPermission] = useState<OsPermission>('unknown');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    const read = () =>
      void call<OsPermission>('notification_permission').then(
        (value) => live && setPermission(value),
        // Unread, nothing is shown: the notifications themselves still go out as before.
        () => {},
      );
    read();
    window.addEventListener('focus', read);
    return () => {
      live = false;
      window.removeEventListener('focus', read);
    };
  }, []);
  const notice = permissionNotice(permission, asking);
  if (!notice) return null;
  const { action } = notice;
  const act = (kind: 'request' | 'settings') => {
    setError('');
    if (kind === 'settings')
      return void call('notification_settings_open').catch((e: unknown) => setError(errorText(e)));
    setAsking(true);
    void call<OsPermission>('notification_permission_request')
      .then(setPermission, (e: unknown) => setError(errorText(e)))
      .finally(() => setAsking(false));
  };
  return (
    <div className="setting-row notification-permission" role="status">
      <span>
        {notice.text}
        {error && <span className="notification-permission-error"> {error}</span>}
      </span>
      {action && (
        <button type="button" onClick={() => act(action.kind)}>
          {action.label}
        </button>
      )}
    </div>
  );
}
