import { tr } from '../../lib/i18n';
export function PermissionEditor({
  value,
  change,
}: {
  value: string;
  change: (value: string) => void;
}) {
  const numeric = /^[0-7]{1,3}$/.test(value) ? Number.parseInt(value, 8) : 0;
  return (
    <div className="permission-grid">
      <span>{tr('sftp.permissionEditor.target')}</span>
      <span>{tr('sftp.permissionEditor.read')}</span>
      <span>{tr('sftp.permissionEditor.write')}</span>
      <span>{tr('sftp.permissionEditor.run')}</span>
      {[
        tr('sftp.permissionEditor.owner'),
        tr('sftp.permissionEditor.group'),
        tr('sftp.permissionEditor.other'),
      ].map((who, row) => (
        <div className="permission-row" key={who}>
          <strong>{who}</strong>
          {[4, 2, 1].map((bit, col) => {
            const mask = bit << (6 - row * 3);
            return (
              <input
                key={bit}
                type="checkbox"
                aria-label={`${who} ${[tr('sftp.permissionEditor.read'), tr('sftp.permissionEditor.write'), tr('sftp.permissionEditor.run')][col]}`}
                checked={!!(numeric & mask)}
                onChange={(e) =>
                  change(
                    (e.target.checked ? numeric | mask : numeric & ~mask)
                      .toString(8)
                      .padStart(3, '0'),
                  )
                }
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
